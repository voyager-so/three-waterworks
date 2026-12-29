import {bindLighting,lightSpray,type WaterLightingOptions} from './lighting.js'
import {
  BufferAttribute, BufferGeometry, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshBasicNodeMaterial, PlaneGeometry, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraPosition, cameraWorldMatrix, positionGeometry, positionWorld,
  texture3D, uniform, varying, vec3, wgslFn,
} from 'three/tsl'
import { BREAKER_EXTENT, BREAKER_PERIOD, breakerClock, lipFromProfile, profileAtPhase, strikePhase } from './breaker-profile.js'
import { strikeJets } from './surf-jets.js'
import { SUN, swellWGSL } from './waves.js'
import { noiseVolume } from './noise-volume.js'

/** Anchor a family of turbulent pockets to a single local lip strike.
 * Store a cycle offset, so particles follow the peel without resetting the
 * entire beach when the simulation clock wraps. */
function pockets(){
  const plane=new PlaneGeometry()
  const geo=new InstancedBufferGeometry()
  geo.setIndex(plane.index)
  geo.setAttribute('position',plane.attributes.position)
  const jets=strikeJets(),bursts=jets.length*3+Math.ceil(jets.length/3),count=bursts+3450
  const origin=new InstancedBufferAttribute(new Float32Array(count*4),4)
  const launch=new InstancedBufferAttribute(new Float32Array(count*4),4)
  let seed=47893
  const rand=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
  let k=0
  // The broad wind veil only needs one plume for every three jets.
  const scales=[.44,.73,.93,.69],sizes=[.21,.14,.078,-.43]
  for(const [i,jet] of jets.entries()){
    const n=i%3===0?4:3
    for(let j=0;j<n;j++,k++){
      const scale=scales[j],size=sizes[j]
      origin.setXYZW(k,jet.x,jet.y,jet.z,jet.offset)
      launch.setXYZW(k,
        jet.vx*scale,jet.vy*scale,jet.vz*scale+.34*jet.power,
        size*jet.power*(.74+.51*rand()))
    }
  }
  // Ribbons detach before impact. Inherit their tangential velocity
  // from the local lip trajectory, then continue under gravity.
  for(let i=bursts;i<count;i++){
    const x=(rand()*2-1)*(BREAKER_EXTENT-1)
    const phase=.52+(strikePhase(x)-.52)*Math.sqrt(rand())
    const tip=lipFromProfile(profileAtPhase(x,phase),x)
    const next=lipFromProfile(profileAtPhase(x,phase+.001),x)
    const dt=BREAKER_PERIOD*.001
    const size=(.006+.023*rand()**4)*Math.min(1,tip.height*.69)
    origin.setXYZW(i,x,tip.y,tip.z,breakerClock(x,0)-phase)
    launch.setXYZW(i,(rand()-.5)*2.6,Math.min(-.05,(next.y-tip.y)/dt+.73*rand()),
      Math.max(.21,(next.z-tip.z)/dt)+.23+1.3*rand(),size)
  }
  geo.setAttribute('pocketOrigin',origin)
  geo.setAttribute('pocketLaunch',launch)
  geo.instanceCount=count
  return geo
}

const transport=wgslFn(`fn surfPocket(p:vec3f,a:vec4f,b:vec4f,cycle:f32,cam:mat4x4f)->vec4f{
  let age=fract(cycle+a.w)*${BREAKER_PERIOD}.;
  let wind=b.w<0.;
  let ribbon=b.y<0.;
  let life=select(select(1.08,1.34,wind),.55,ribbon);
  if(age>life){return vec4f(a.xyz,1.);}
  let drag=1.-exp(-age);
  let arc=vec3f(b.x*drag,b.y*age-4.905*age*age,b.z*drag);
  let drift=vec3f(b.x*drag+1.6*(age-drag),(.43+b.y*.68)*drag,b.z*.82*drag-.31*age);
  let center=a.xyz+select(arc,drift,wind);
  // Suppress extremely large fragments when the tracking camera passes
  // through the veil. Collapse spent pockets before rasterisation.
  let depth=dot(cam[3].xyz-center,cam[2].xyz);
  let available=saturate((depth-.42)/1.45)*(1.-.81*smoothstep(.57,1.,age/life));
  let growth=select(.28+.72*smoothstep(.0,.245,age),.69+.37*smoothstep(0.,.18,age),ribbon);
  let spread=abs(b.w)*(growth+select(.0,age*.35,wind))*available;
  let velocity=vec3f(b.x*(1.-drag),b.y-9.81*age,b.z*(1.-drag));
  let projected=vec2f(dot(velocity,cam[0].xyz),dot(velocity,cam[1].xyz));
  let axis=projected*inverseSqrt(.04+dot(projected,projected));
  let aspect=select(select(.53,.36,ribbon),1.,wind);
  let shear=.31+.47*fract(7.43*a.x+3.12*b.z);
  let tail=select(.56*shear+.17*min(length(projected),5.),.24,wind);
  // Bound the vertical extent of the sheared quad. A spent jet can
  // disappear below the water well before its nominal lifetime ends.
  let up=vec2f(cam[0].y,cam[1].y);
  let reach=abs(aspect*up+tail*dot(axis,up)*axis);
  if(center.y+spread*(reach.x+reach.y)<0.){return vec4f(center,1.);}
  let q=p.xy*aspect+axis*dot(axis,p.xy)*tail;
  let position=center+(cam[0].xyz*q.x+cam[1].xyz*q.y)*spread*2.;
  return vec4f(position,age/life);
}`)

// Integrate three short segments across a spherical chord of entrained
// air. Lookup coordinates rotate with the world, not the view. The shared
// octave volume gives a changing silhouette and a fine aerated rind.
const mist=wgslFn(`fn surfAir(
  q:vec2f,p:vec3f,cam:mat4x4f,phase:f32,a:vec4f,b:vec4f,
  volume:texture_3d<f32>,smp:sampler,sun:vec3f,tint:vec3f
)->vec4f{
  let radius=dot(q,q);
  if(radius>=1. || p.y<=.012 || phase>=1.){return vec4f(0.);}
  let wind=b.w<0.;
  let base=cam[0].xyz*q.x+cam[1].xyz*q.y;
  let thickness=sqrt(1.-radius);
  let seed=a.xyz*vec3f(.461,.95,.68)+b.xyz*.53;
  let drift=vec3f(.23,-.32,.19)*phase;
  let fade=smoothstep(0.,.041,phase)*(1.-smoothstep(.35,1.,phase));
  let lift=fade*smoothstep(.012,.13,p.y);
  // Windblown vapour is optically thin; a single sample suffices.
  if(wind){
    let haze=textureSampleLevel(volume,smp,seed+base*.24+drift,0.);
    let veil=smoothstep(.19,.71,haze.r+.45*haze.g-.34*radius);
    return vec4f(vec3f(.99,1.22,1.26),lift*.092*veil*thickness);
  }
  var light=vec3f(0.);
  var through=1.;
  for(var i=0;i<3;i++){
    let slice=base+cam[2].xyz*thickness*(.68-.68*f32(i));
    let st=seed+slice*.18+drift+phase*.12*slice.yzx;
    let a0=textureSampleLevel(volume,smp,st,0.);
    let fine=textureSampleLevel(volume,smp,st*3.41+.14*a0.rga,0.);
    let voids=.56*a0.x+.27*a0.y+.17*fine.g;
    let torn=abs(fine.r-.49)+.37*abs(a0.b-.55);
    let density=smoothstep(.28,.58,voids+.46*torn-.25*radius-.04);
    let depth=thickness*density*.64;
    let exposed=saturate(.47+dot(slice,sun)+.81*(.56-a0.a));
    let bubble=.69+.54*fine.g+.25*(fine.b-.5);
    let shade=smoothstep(.34,1.26,p.y+.69*(a0.r-.5)+.22*exposed);
    let fill=mix(tint*.34+vec3f(.018,.019,.14),vec3f(.75,.93,1.17),.13+.68*shade);
    let color=(fill*(.47+.61*exposed)+1.18*shade*exposed*exposed)*bubble;
    light+=through*depth*color;
    through*=1.-depth;
  }
  if(through>=1.){return vec4f(0.);}
  let streak=textureSampleLevel(volume,smp,seed+base*.53+drift,0.).g;
  let cuts=smoothstep(.27,.65,streak+.12*(1.-radius));
  let alpha=(1.-through)*lift*select(.31+.69*cuts,.13+.64*cuts,b.y<0.);
  return vec4f(light/max(.001,1.-through),alpha);
}`)

// A parcel of wind-torn foam. The large drops follow gravity but the
// entrained mist accelerates with the offshore wind and stays aloft.
// Jets carry a second population along +X through the mouth of the tube.
function spindrift(){
  const geometry=new InstancedBufferGeometry(),plane=new PlaneGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position',plane.attributes.position)
  const jets=strikeJets()
  const groups=470,perGroup=4,count=groups*perGroup+jets.length
  const birth=new InstancedBufferAttribute(new Float32Array(4*count),4)
  const motion=new InstancedBufferAttribute(new Float32Array(4*count),4)
  let seed=7643,i=0
  const random=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
  for(let k=0;k<groups;k++){
    const cx=48*(random()-.5),start=.437+random()*.181
    const impulse=.66+.67*random()**1.8
    for(let j=0;j<perGroup;j++,i++){
      const x=cx+.29*(random()-.5),phase=start+.013*(random()-.5)
      const s=profileAtPhase(x,phase)
      const h=Math.min(1,s.height*.53)
      const speed=impulse*h
      const size=(j===0?.21+.15*random():.036+.137*random()**2)*h
      birth.setXYZW(i,x,s.height-.047,s.z+s.height*(.14+.26*random()),breakerClock(x,0)-phase)
      motion.setXYZW(i,(random()-.32)*1.31*speed,(1.76+1.52*random())*speed,-(.79+1.22*random())*speed,size)
    }
  }
  for(const jet of jets){
    // Air squeezed out along the tube outruns the peeling front.
    // Keep this thin, fast population inside the fold at release.
    const vent=random()<.27
    const size=(vent?.21+.24*random():.08+.137*random())*jet.power
    birth.setXYZW(i,jet.x,jet.y,jet.z-(vent?.38:0),jet.offset)
    if(vent)motion.setXYZW(i,27+14*random(),.58+jet.vy*.48,-1.94+1.34*random(),-size)
    else motion.setXYZW(i,jet.vx+random(),.4+jet.vy*.83,.38+jet.vz*.69,-size)
    i++
  }
  geometry.instanceCount=count
  geometry.setAttribute('airSource',birth)
  geometry.setAttribute('airDrift',motion)
  return geometry
}

export const spitDrift={drag:1.86,wind:[21,-.22,.64],life:1.38} as const

const loft=wgslFn(`fn surfLoft(p:vec3f,start:vec4f,kick:vec4f,cycle:f32,cam:mat4x4f)->vec4f{
  let age=fract(cycle+start.w)*${BREAKER_PERIOD}.;
  let spit=kick.w<0.;
  let jet=kick.x>20.;
  let life=select(1.29,select(1.07,${spitDrift.life},jet),spit);
  if(age>life){return vec4f(start.xyz,1.);}
  let rate=${spitDrift.drag};
  let drag=(1.-exp(-rate*age))/rate;
  let breeze=vec3f(1.46,-1.07,-3.7);
  let tick=floor(cycle+start.w);
  let gust=1.+.32*sin(2.83*tick+.86*start.x+1.32*start.z);
  let wind=kick.xyz*gust*drag+breeze*(age-drag);
  // In the sealed part of the tube displaced air outruns the peel.
  // Let the finest droplets approach its speed instead of still air.
  let vent=kick.xyz*drag+select(vec3f(1.9,-.53,.24),vec3f(${spitDrift.wind.join(',')}),jet)*(age-drag);
  let center=start.xyz+select(wind,vent,spit);
  let gap=dot(cam[3].xyz-center,cam[2].xyz);
  let radius=min(.105*max(0.,gap),abs(kick.w)*(.58+select(.81,1.46,jet)*age))*smoothstep(.18,1.1,gap);
  let velocity=select(mix(kick.xyz*gust,breeze,drag*rate),kick.xyz,spit);
  let speed=vec2f(dot(velocity,cam[0].xyz),dot(velocity,cam[1].xyz));
  let stretch=select(.94,.51,spit)+.59*age;
  let up=vec2f(cam[0].y,cam[1].y);
  let reach=abs(up+speed*dot(speed,up)*stretch/(.31+dot(speed,speed)));
  if(center.y+radius*(reach.x+reach.y)<0.){return vec4f(center,1.);}
  let q=p.xy+speed*dot(p.xy,speed)*stretch/(.31+dot(speed,speed));
  return vec4f(center+radius*2.*(q.x*cam[0].xyz+q.y*cam[1].xyz),age/life);
}`)

const veil=wgslFn(`fn surfVeil(q:vec2f,p:vec3f,eye:vec3f,age:f32,start:vec4f,kick:vec4f,sun:vec3f,key:vec3f,
    volume:texture_3d<f32>,smp:sampler)->vec4f{
  let r=dot(q,q);
  if(r>=1. || age>=1. || p.y<=.03){return vec4f(0.);}
  let spit=kick.w<0.;
  let st=start.xyz*.316+kick.xyz*.42+vec3f(q*.27,age*.23);
  let billow=textureSampleLevel(volume,smp,st,0.);
  let tuft=textureSampleLevel(volume,smp,st*3.16+.14*billow.rga,0.);
  let grain=textureSampleLevel(volume,smp,st*9.81+.19*tuft.rgb,0.);
  let density=smoothstep(.22,.79,.53*billow.r+.34*tuft.g+.42*grain.r-.33*r-.13);
  let lift=smoothstep(.0,.095,age)*(1.-smoothstep(.17,1.,age))*smoothstep(.03,.23,p.y);
  let sunward=pow(saturate(dot(sun,normalize(p-eye))),6.);
  let exposed=smoothstep(.13,1.34,p.y+.46*(billow.r-.5));
  let forward=key*(.34+1.86*sunward)*(.23+.77*exposed);
  let fill=mix(vec3f(.083,.213,.25),vec3f(.96,1.18,1.27),.25+.61*exposed+.34*(tuft.g-.5));
  let depth=select(.72,select(.14,.29,kick.x>20.),spit)*density*(1.-r);
  return vec4f(fill+forward,depth*lift);
}`)

function windLayer(samples:{volume:ReturnType<typeof texture3D>;smp:ReturnType<typeof texture3D>},lighting?:WaterLightingOptions){
  const live=bindLighting(lighting),cycle=uniform(0)
  const start=attribute('airSource','vec4'),kick=attribute('airDrift','vec4')
  const state=loft({p:positionGeometry,start,kick,cycle,cam:cameraWorldMatrix}) as Node<'vec4'>
  const haze=veil({q:varying(positionGeometry.xy.mul(2)),p:positionWorld,eye:cameraPosition,
    age:varying(state.w).setInterpolation('flat'),start:varying(start).setInterpolation('flat'),
    kick:varying(kick).setInterpolation('flat'),...samples,
    sun:live?.sun??vec3(...SUN.reef).normalize(),key:live?.key??vec3(1,.88,.63)}) as Node<'vec4'>
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  material.positionNode=state.xyz
  material.colorNode=haze.rgb
  material.opacityNode=haze.w
  const mesh=new Mesh(spindrift(),material)
  mesh.frustumCulled=false
  mesh.renderOrder=6
  mesh.name='Offshore wind and barrel mist'
  return {mesh,cycle}
}

// A column stores one source on the strike line. Independent lobes
// leave that source with different impulses. Each quad bounds an optical
// chord through a pocket, never the visible surface of the roller.
const columns=740
function bore(high:boolean){
  const rows=high?4:3,count=columns*rows*4
  const phase=new Float32BufferAttribute(new Float32Array(count*3),3)
  const position=new Float32BufferAttribute(new Float32Array(count*3),3)
  const pool=new Float32BufferAttribute(new Float32Array(count*2),2)
  const parcel=new Float32BufferAttribute(new Float32Array(count*4),4)
  const indices=new Uint16Array(columns*rows*6)
  const line=Array.from({length:columns},(_,i)=>{
    const x=BREAKER_EXTENT*(2*i/(columns-1)-1)
    const strike=strikePhase(x),lip=lipFromProfile(profileAtPhase(x,strike),x)
    return {x,z:lip.z,h:lip.height,offset:breakerClock(x,0)-strike}
  })
  let seed=32915
  const rand=()=> (seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296
  for(let i=0;i<columns;i++){
    const {x,z,h,offset}=line[i]
    let centre=0,clock=0
    for(let j=-6;j<=6;j++){
      const near=line[Math.max(0,Math.min(columns-1,i+j))],w=(7-Math.abs(j))/49
      centre+=w*near.z
      clock+=w*near.offset
    }
    for(let j=0;j<rows;j++){
      const k=j*columns+i
      const lateral=(j+rand())/rows-.5
      const lift=rand(),radius=.115+.119*rand(),spin=rand()
      indices.set([4*k,4*k+1,4*k+2,4*k+2,4*k+1,4*k+3],6*k)
      for(let a=0;a<4;a++){
        const v=4*k+a
        position.setXYZ(v,x,2*(a%2)-1,2*Math.floor(a/2)-1)
        phase.setXYZ(v,z,h,offset)
        pool.setXY(v,centre,clock)
        parcel.setXYZW(v,lateral,lift,radius,spin)
      }
    }
  }
  const geo=new BufferGeometry()
  geo.setAttribute('position',position)
  geo.setAttribute('borePhase',phase)
  geo.setAttribute('poolStrike',pool)
  geo.setAttribute('parcel',parcel)
  geo.setIndex(new BufferAttribute(indices,1))
  return geo
}

const roll=wgslFn(`fn surfRoll(q:vec3f,a:vec3f,pool:vec2f,r:vec4f,cycle:f32,t:f32,cam:mat4x4f,
  volume:texture_3d<f32>,smp:sampler)->vec4f{
  let age=(fract(cycle+pool.y+.5)-.5)*${BREAKER_PERIOD}.;
  if(age<-.16 || age>2.48){return vec4f(q.x,-1.,a.x,0.);}
  let u=max(0.,age+.105);
  let build=smoothstep(-.16,.074,age);
  let energy=build*exp(-.96*u)*saturate(a.y*.63);
  let st=vec3f(q.x*.34-.057*u,cycle*.17+u*.36,.29*r.x-.24*u);
  let plume=textureSampleLevel(volume,smp,st,0.)-.5;
  let eddy=textureSampleLevel(volume,smp,st*2.61+.19*plume.rga,0.)-.5;
  let spin=6.28*r.w+u*(4.4+1.7*r.y);
  let z=mix(pool.x,a.x,.17)+.16+u*(1.15-.143*u)+r.x*(1.22+.63*u)
    +.44*plume.a+.31*eddy.r+.108*sin(spin);
  let x=q.x+.17*plume.g+.145*eddy.b+.13*u*(r.w-.38);
  let p=vec2f(x,z);
  var swell=vec3f(0.);
  ${swellWGSL('reef')}
  let sea=swell.x*(1.-smoothstep(-3.,5.5,z));
  let crest=exp(-10.*r.x*r.x);
  let lift=(.47+.51*r.y+.97*plume.r+.47*eddy.g+.12*cos(spin))*crest;
  let y=sea+energy*(lift+max(.0,.092*a.y-sea))-.05+.038*eddy.a;
  let center=vec3f(x,y,z);
  let depth=dot(cam[3].xyz-center,cam[2].xyz);
  // Seen along the peel, many distant columns cover the same pixels.
  // Thin adjacent rows in stages, exchanging projected area for density.
  // Source-space parity keeps the same survivors through a camera move.
  let column=round((q.x/${BREAKER_EXTENT}.+1.)*${(columns-1)/2});
  let row=floor(4.*(r.x+.5));
  let first=smoothstep(2.4,6.3,depth);
  let second=smoothstep(6.3,13.,depth);
  let parity=(column+row)%2.;
  let group=(floor(column*.5)+row)%2.;
  let keep=1.-select(second*group,first,parity>.5);
  if(keep<=0. || depth<.13){return vec4f(center,0.);}
  let radius=keep*min(.12*depth,r.z*(.36+.97*energy+.32*crest));
  let alpha=build*(1.-smoothstep(1.28,2.48,age))*saturate(a.y*.74)*smoothstep(.13,.73,depth);
  let width=radius*(1.+.39*u);
  let height=radius*(.5+.73*energy);
  // The opacity ramp vanishes at every corner below this level.
  if(y+abs(cam[0].y)*width+abs(cam[1].y)*height<sea-.08){return vec4f(center,0.);}
  let pos=center+cam[0].xyz*q.y*width+cam[1].xyz*q.z*height;
  let weight=1.+.67*first+1.12*second;
  return vec4f(pos,alpha*weight*smoothstep(-.08,.095,pos.y-sea));
}`)

const churn=(high:boolean)=>wgslFn(`fn surfChurn(p:vec3f,q:vec3f,cam:mat4x4f,age:f32,r:vec4f,strength:f32,foam:f32,
  volume:texture_3d<f32>,smp:sampler,sun:vec3f,key:vec3f,tint:vec3f)->vec4f{
  let rr=dot(q.yz,q.yz);
  if(rr>=1. || strength<.001){return vec4f(0.);}
  let path=sqrt(1.-rr);
  let view=cam[2].xyz;
  let slice=cam[0].xyz*q.y+cam[1].xyz*q.z+view*path;
  let seed=vec3f(.41*q.x,1.7*r.w,.42*r.x)+vec3f(-.05,.28,-.36)*age;
  let st=seed+.134*slice;
  let cell=textureSampleLevel(volume,smp,st,0.);
  let swirl=st*3.4+.14*cell.rga;
  let tuft=textureSampleLevel(volume,smp,swirl,0.);
  let grain=textureSampleLevel(volume,smp,swirl*4.9+.22*tuft.bgr,0.);
  let mass=.49*cell.r+.38*tuft.g+.21*grain.a+.26*(grain.r-.5);
  let density=smoothstep(.19,.57,mass-.39*rr);
  if(density<.004){return vec4f(0.);}
  let optical=foam*strength*6.6*path*density;
  let shade=textureSampleLevel(volume,smp,st+.114*sun,0.);
  // Estimate the sunward path through this billow and its neighbour.
  // The dense core sees mostly scattered light from below the interface.
  let rim=textureSampleLevel(volume,smp,swirl+.18*sun,0.);
  // The low sun crosses several pockets. Sample a shared density
  // field moving with the bore so neighbouring lobes share shadows.
  let plume=p-vec3f(0.,.24,1.23)*age;
  let bank=${high?'textureSampleLevel(volume,smp,plume*.23+sun*.083,0.)':'vec4f(.5)'};
  let cover=max(0.,.96-p.y+.49*(shade.g-.5)+.31*(cell.r-.5)+1.37*(bank.r-.5));
  let layer=saturate(.8*shade.r+.63*rim.g+.48*tuft.r-.6);
  let scatter=exp(-3.18*cover-2.93*layer*(1.-dot(slice,sun)));
  let forward=pow(saturate(dot(-view,sun)),6.);
  let fill=mix(tint*.27+vec3f(.019,.023,.101),vec3f(.54,.68,.81),
    saturate(.41+.24*path+.85*(tuft.r-.5)-.46*cover));
  let light=fill+key*scatter*(1.36+.87*forward);
  return vec4f(light*(.45+1.1*grain.g+.39*(grain.b-.7)),1.-exp(-optical));
}`)

export function createWhitewater(scene:Scene,lighting?:WaterLightingOptions,high=true){
  const texture=noiseVolume(),volume=texture3D(texture)
  const live=bindLighting(lighting)
  const sample={volume,smp:volume}
  const wind=high?windLayer(sample,lighting):undefined
  if(wind)scene.add(wind.mesh)
  const cycle=uniform(0),foam=uniform(1),t=uniform(0)
  const birth=attribute('pocketOrigin','vec4'),kick=attribute('pocketLaunch','vec4')
  const state=transport({p:positionGeometry,a:birth,b:kick,cycle,cam:cameraWorldMatrix}) as Node<'vec4'>
  const vapor=mist({q:varying(positionGeometry.xy.mul(2)),p:positionWorld,cam:cameraWorldMatrix,
    sun:live?.sun?.mul(.52)??vec3(-.23,.47,0),tint:live?.scatter??vec3(.106,.33,.37),
    phase:varying(state.w).setInterpolation('flat'),a:varying(birth).setInterpolation('flat'),
    b:varying(kick).setInterpolation('flat'),...sample}) as Node<'vec4'>
  const air=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  air.positionNode=state.xyz
  air.colorNode=vapor.rgb
  air.opacityNode=vapor.a
  const plume=new Mesh(pockets(),air)
  plume.name='Entrained air'
  plume.frustumCulled=false
  plume.renderOrder=5

  const data=attribute('borePhase','vec3')
  const pool=attribute('poolStrike','vec2')
  const r=attribute('parcel','vec4')
  const position=roll({q:positionGeometry,a:data,r,pool,cam:cameraWorldMatrix,cycle,t,...sample}) as Node<'vec4'>
  const color=churn(high)({p:positionWorld,q:varying(positionGeometry),cam:cameraWorldMatrix,r:varying(r).setInterpolation('flat'),
    key:live?.key??vec3(1,.92,.78),sun:live?.sun??vec3(...SUN.reef).normalize(),tint:live?.scatter??vec3(.046,.27,.29),
    age:varying(cycle.add(pool.y).add(.5).fract().sub(.5).mul(BREAKER_PERIOD)).setInterpolation('flat'),strength:varying(position.w),foam,...sample}) as Node<'vec4'>
  const white=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  white.positionNode=position.xyz
  white.colorNode=color.xyz
  white.opacityNode=color.w
  const roller=new Mesh(bore(high),white)
  roller.name='Breaking foam roller'
  roller.frustumCulled=false
  roller.renderOrder=4
  lightSpray(air,lighting)
  scene.add(plume,roller)
  return {
    volume,
    update(phase:number,spray:boolean,amount:number,swellTime:number){
      t.value=swellTime
      cycle.value=phase
      foam.value=amount
      if(wind){wind.mesh.visible=spray;wind.cycle.value=phase}
      plume.visible=spray
      roller.visible=amount>0
    },
    dispose(){
      for(const mesh of [plume,roller,wind?.mesh]){
        if(!mesh)continue
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
      texture.dispose()
    },
  }
}
