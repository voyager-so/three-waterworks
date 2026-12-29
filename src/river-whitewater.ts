import {StorageBufferAttribute,type WebGPURenderer} from 'three/webgpu'
import {Fn,instanceIndex,storage,uint,uniform,vec2,wgslFn} from 'three/tsl'
import {patches} from './river-rapids.js'
import {riverEnd,type RiverSource} from './river-layout.js'

// Locate the foot of a fall by the loss of downstream speed.
// A falling sheet stays green until the jet slows down.
// A rising bed that stops the same flow instead makes a rock pillow.
const impact=wgslFn(`fn rapidImpact(c:vec4f,a:vec4f,b:vec4f,l:vec4f,r:vec4f,trail:vec4f)->vec4f{
  let u=a.yz/max(.045,a.x);
  let v=c.yz/max(.045,c.x);
  let w=b.yz/max(.045,b.x);
  let left=l.y/max(.045,l.x);
  let right=r.y/max(.045,r.x);
  let across=select(r,l,v.x>0.);
  let wet=smoothstep(.012,.115,c.x);
  let jet=smoothstep(.38,1.16,u.y*inverseSqrt(9.81*max(.06,a.x)));
  let loss=max(0.,u.y-v.y+.23*(v.y-w.y));
  let ledge=smoothstep(.08,.54,b.w-c.w);
  let pillow=ledge*smoothstep(.32,1.87,u.y)*smoothstep(.08,.91,u.y-w.y);
  let crash=jet*smoothstep(.12,1.27,loss)*(1.-.78*ledge);
  // At a bend, cross-stream jets hit the shoulders from either side.
  let side=smoothstep(.74,2.24,max(left,-right))*smoothstep(.36,1.89,left-right);
  let sheet=smoothstep(.04,.24,across.x)*smoothstep(.11,.41,across.x+across.w-c.x-c.w);
  let foot=sheet*smoothstep(.04,.37,c.x-across.x)*smoothstep(.52,1.67,abs(v.x));
  let drop=a.w+a.x-c.w-c.x;
  // A plunging jet can keep most of its horizontal speed on landing.
  // Look for depth recovery and an end to the descent below a wet lip.
  let toe=smoothstep(.13,.42,drop)*smoothstep(-.15,.07,b.x+b.w-c.x-c.w)
    *smoothstep(.03,.32,c.x-a.x)*smoothstep(.72,1.75,v.y)*smoothstep(.015,.13,a.x);
  let jump=max(max(crash,side),max(foot,toe));
  let tongue=smoothstep(.09,.39,drop)*smoothstep(.86,2.12,v.y)*(1.-jump);
  return wet*vec4f(jump,pillow,tongue,trail.w);
}`)

// The two downstream crests share the position of the source, while
// individual lobes rise and collapse at different times across the wave.
const train=wgslFn(`fn rapidTrain(p:vec2f,c:vec4f,m:vec4f,l:vec4f,r:vec4f,
    a:vec4f,b:vec4f,d:vec4f,e:vec4f,f:vec4f,t:f32,west:vec4f,east:vec4f,north:vec4f,south:vec4f)->vec4f{
  let q=2.79*p.x+.67*p.y;
  let boil=sin(q-3.52*t+.94*sin(2.34*p.y+1.79*t))+.63*cos(1.77*q+4.24*t-1.26*p.y);
  let crest=.48*m.x+.26*(l.x+r.x);
  let speed=length(c.yz)/max(.05,c.x);
  let broken=smoothstep(.28,1.86,speed);
  let wave=broken*(.64*d.x+.38*f.x);
  let toe=.54*a.x+.21*(l.x+r.x);
  let roll=max(crest,toe);
  let air=max(roll,max(.83*m.y,.54*m.w))+.74*wave+.22*a.x;
  let trough=broken*(.089*b.x+.049*e.x);
  let rise=(.33+.095*boil)*roll+.26*m.y+(.32+.12*boil)*wave;
  // Spread the head of a pile over its shoulders instead of adding
  // the full rise of every wave at an intersection.
  let height=.53*tanh(2.27*(rise+.088*m.w))-trough;
  let wet=smoothstep(.012,.17,c.x);
  // A dry cell stores the height of the rock. Extrapolate wet stage
  // there before filtering, or the spline climbs up a vertical bank.
  let depth=vec4f(west.x,east.x,north.x,south.x);
  let levels=depth+vec4f(west.w,east.w,north.w,south.w);
  let weights=smoothstep(vec4f(.001),vec4f(.037),depth);
  let total=dot(weights,vec4f(1.));
  let stage=c.x+c.w;
  let edge=min(stage,(dot(levels,weights)+stage*max(0.,.35-total))/max(.35,total));
  return vec4f(wet*vec3f(height,saturate(air),m.z),mix(edge,stage,smoothstep(0.,.018,c.x)));
}`)

export function riverRollers(source:RiverSource,width:number,height:number,dx:number){
  const count=width*height
  const hits=new StorageBufferAttribute(count,4),waves=new StorageBufferAttribute(count,4)
  const state=storage(source.state,'vec4').toReadOnly(),foam=storage(source.foam,'vec4').toReadOnly()
  const forces=storage(hits,'vec4'),read=storage(hits,'vec4').toReadOnly()
  const out=storage(waves,'vec4'),time=uniform(0)
  const i=instanceIndex
  const x=i.mod(uint(width)),z=i.div(uint(width))
  const at=(offset:number,side=0)=>uint(z.toFloat().add(Math.round(offset/dx)).clamp(0,height-1)
    .mul(width).add(x.toFloat().add(side).clamp(0,width-1)))
  const locate=Fn(()=>{
    forces.element(i).assign(impact(state.element(i),state.element(at(-.65)),state.element(at(.46)),
      state.element(at(0,-2)),state.element(at(0,2)),foam.element(i)))
  })().compute(count).setName('River impacts')
  const build=Fn(()=>{
    const tap=(offset:number,side=0)=>read.element(at(offset,side))
    const p=state.element(i)
    const pos=x.toFloat().sub((width-1)*.5).mul(dx)
    const station=z.toFloat().sub((height-1)*.5).mul(dx)
    out.element(i).assign(train(vec2(pos,station),p,read.element(i),tap(0,-1),tap(0,1),
      tap(-.26),tap(-.78),tap(-1.37),tap(-1.93),tap(-2.51),time,
      state.element(at(0,-1)),state.element(at(0,1)),state.element(at(-dx)),state.element(at(dx))))
  })().compute(count).setName('River standing waves')
  return {
    waves,field:storage(waves,'vec4').toReadOnly(),
    update(renderer:WebGPURenderer,t:number){
      time.value=t
      renderer.compute([locate,build])
    },
    dispose(){locate.dispose();build.dispose();hits.dispose();waves.dispose()},
  }
}

// Add intermediate rows and columns in the central reach only. Share
// their boundary vertices with the coarse outer grid and end extensions.
export function rapidAxis(count:number,centre:number,radius:number,steps:number){
  const axis:number[]=[]
  for(let i=0;i<count;i++){
    axis.push(i)
    if(i+1<count&&Math.abs(i+.5-centre)<radius){
      for(let k=1;k<steps;k++)axis.push(i+k/steps)
    }
  }
  return axis
}

// Quadratic B-spline on the nearest nine water columns. Differentiate
// the raised surface itself so light follows the curve across triangles.
export const rollerCurve=wgslFn(`fn rollerCurve(f:vec2f,grid:vec4f,p:vec2f,grade:f32,
    a:vec4f,b:vec4f,c:vec4f,d:vec4f,e:vec4f,g:vec4f,h:vec4f,j:vec4f,k:vec4f)->mat3x3f{
  let l=.5*(.5-f)*(.5-f);
  let m=.75-f*f;
  let r=.5*(.5+f)*(.5+f);
  let top=a*l.x+b*m.x+c*r.x;
  let mid=d*l.x+e*m.x+g*r.x;
  let bot=h*l.x+j*m.x+k*r.x;
  let q=top*l.y+mid*m.y+bot*r.y;
  let lo=a*l.y+d*m.y+h*r.y;
  let hi=c*l.y+g*m.y+k*r.y;
  let dx=(lo*(f.x-.5)+(b*l.y+e*m.y+j*r.y)*(-2.*f.x)+hi*(f.x+.5))/grid.z;
  let dz=(top*(f.y-.5)-mid*(2.*f.y)+bot*(f.y+.5))/grid.z;
  let edge=.5*(grid.y-1.)*grid.z;
  let stage=q.w-grade*(p.y-clamp(p.y,-edge,edge));
  return mat3x3f(vec3f(stage,dx.w+.72*dx.x,dz.w+.72*dz.x),q.xyz,vec3f(0.));
}`)

// The envelope is fixed to the jump. Let material crests deform its
// silhouette and curl the raised face back towards the incoming tongue.
export const boilLift=wgslFn(`fn boilLift(p:vec2f,roll:vec3f,grid:vec4f,stage:f32,t:f32,
    near:vec4f,far:vec4f,rise:vec2f,sun:vec3f,
    region:vec4f,field:texture_2d<f32>,linear:sampler)->vec4f{
  let cap=patchAt(p,region,field,linear);
  let weight=patchWeight((p-region.xy)/32.);
  let wet=1.-riverEndFade(p.y,grid,2.,0.);
  let body=cap.r/(.53+cap.r);
  let crest=weight*clamp(.61*cap.a+.53*body-.53,-.34,.47);
  let back=13.1*p.y+5.63*t+1.13*sin(8.4*p.x+2.4*t);
  let lip=sin(back)*sin(9.7*p.x+4.2*p.y+2.14*t+1.12*sin(5.1*p.y-3.4*t));
  let lift=roll.x*(1.01+.23*crest)+roll.y*(.058*crest+.078*lip+.038*cos(1.41*back));
  // Two short sunward rays shade the sheltered side of the roll.
  // Include dry rock as an occluder even where stage is extrapolated.
  let up=vec2f(near.x+near.w,far.x+far.w)+rise-stage-lift;
  let reach=vec2f(1.,2.)*grid.z*2.24;
  let slope=up/reach-sun.y/max(.1,length(sun.xz));
  let shadow=smoothstep(-.19,.31,max(slope.x,slope.y));
  return wet*vec4f(lift,roll.yz,shadow);
}`,[riverEnd,patches])

export const boilLight=wgslFn(`fn boilLight(p:vec3f,h:f32,flow:vec2f,trail:vec4f,air:vec4f,
    wave:vec4f,eye:vec3f,base:vec3f,deep:vec3f,sun:vec3f,key:vec3f,exposure:f32,amount:f32,
    region:vec4f,field:texture_2d<f32>,linear:sampler,t:f32,tile:texture_2d<f32>,smp:sampler)->vec3f{
  let wet=smoothstep(.012,.106,h);
  // Unroll the carried parcels down the front of a raised crest.
  // The vertical coordinate gives steep flanks a finite footprint.
  let curl=vec2f(sin(11.*p.y+3.*t+6.3*p.z),cos(9.*p.x-2.46*t+7.*p.y));
  let sheet=p.xz+vec2f(0.,-.63*air.x)+.047*air.y*curl;
  let m=patchAt(sheet,region,field,linear);
  let w=patchWeight((p.xz-region.xy)/32.);
  let v=normalize(eye-p);
  let n=normalize(vec3f(-wave.y,1.,-wave.z));
  let facing=saturate(dot(n,sun));
  let churn=saturate(1.42*air.y+.15*trail.w);
  let tongue=air.z*(1.-churn);
  let mat=washSheet(sheet,region,trail.x,churn,sun.xz,field,linear);
  let front=patchAt(sheet+.25*sun.xz,region,field,linear);
  let grain=w*(m.g-m.r)/sqrt(.36+m.r);
  let body=m.r/(.69+m.r);
  let drift=trail.yz-p.xz;
  let q=p.xz+.29*drift/(1.+.6*length(drift));
  let eddy=textureSample(tile,smp,.29*q-.071*t*vec2f(.15,1.)).rg-.5;
  // Give the vertical face its own length in the falling sheet. Pure
  // plan-view projection stretches each pore into a stripe at a lip.
  let face=vec2f(q.x,.83*q.y-.61*p.y);
  let pore=textureSample(tile,smp,1.26*face+.092*eddy-vec2f(.19,.83)*t);
  // Roll the surface of the pile back into the current. A second
  // projection crosses the falling film and keeps the lobe round where
  // the carried sheet runs almost vertically down the back of the crest.
  let bulk=smoothstep(.08,.61,air.y);
  let uv=vec2f(.84*p.x+.27*p.z,.51*p.z-.88*p.y)+.08*curl+.13*eddy;
  let lobe=textureSample(tile,smp,.61*uv+vec2f(.073,.29)*t).rg-.5;
  let tuft=textureSample(tile,smp,1.63*uv+.19*lobe+vec2f(-.19,.64)*t).rg-.5;
  let ridge=dot(lobe,vec2f(.97,.64))+dot(tuft,vec2f(.53,.65));
  let hollow=.61*(pore.r-.5)+.28*(pore.a-pore.b+.08)+.51*(pore.g-.5);
  let grainLight=.57*hollow+.31*eddy.x;
  let clump=w*clamp(.42*m.a+.43*body+.48*grain+.25*mat.y-.44,-.51,.53)
    +grainLight+(1.-w)*(.68*eddy.y+.6*eddy.x);
  let froth=smoothstep(.16,.59,churn+clump+.15*trail.x);
  let lace=smoothstep(.19,.46,mat.x+.74*clump);
  let mass=mix(.62*trail.x,lace,w)*(1.-.85*tongue);
  // A thin part of a lobe transmits the green water in the trough.
  let membrane=.23*bulk*smoothstep(.07,.53,-ridge-.5*grainLight);
  let density=max(mass,.98*froth)*(1.-membrane);
  let cover=saturate(amount*wet*density)*(.53+.45*smoothstep(.2,.98,density));
  let shade=saturate(.48*mat.z+.49*air.w+.49*w*max(0.,front.a-m.a));
  let detail=mix(mat.y+.52*clump,.36*mat.y+.89*ridge+.51*grainLight,bulk);
  let light=saturate(facing+.84*detail+.23*churn);
  let relief=.84+.6*tanh(1.71*detail-.91*shade+.73*grainLight);
  let glint=pow(saturate(dot(reflect(-v,n),sun)),86.);
  let rim=pow(saturate(dot(-v,sun)),4.)*(1.-shade)*(.96-.71*cover);
  let fill=vec3f(.29,.41,.46)*(.97-.31*shade);
  let white=(fill+key*exposure*(.15+1.1*light+glint+.69*rim))*relief;
  let cloud=wet*saturate(amount*(.32*churn+.23*trail.x));
  let green=mix(base,deep*1.64+vec3f(.012,.053,.041),.47*tongue);
  let water=mix(green,vec3f(.012,.117,.096)+deep,.5*wet*churn*(1.-facing));
  let film=mix(water,vec3f(.059,.19,.177)+deep,cloud)*(1.-.31*shade*wet);
  return mix(film,white,cover);
}`,[patches])
