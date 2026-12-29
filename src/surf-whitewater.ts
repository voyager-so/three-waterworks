import {bindLighting,type WaterLightingOptions} from './lighting.js'
import {
  BufferAttribute, BufferGeometry, DoubleSide, Float32BufferAttribute,
  Mesh, MeshBasicNodeMaterial, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraWorldMatrix, positionGeometry, positionWorld,
  texture3D, uniform, varying, vec3, wgslFn,
} from 'three/tsl'
import { BREAKER_EXTENT, BREAKER_PERIOD, breakerClock, breakerEdge, crestBand, lipFromProfile, profileAtPhase, strikePhase } from './breaker-profile.js'
import type { SurfPool } from './surf-pool.js'
import { SUN, swellWGSL } from './waves.js'
import { noiseVolume } from './noise-volume.js'

// A column stores one source on the strike line. Independent lobes
// leave that source with different impulses. Each quad bounds an optical
// chord through a pocket, never the visible surface of the roller.
const columns=740
// Peak and inclination are shared with the drops peeling off the fan.
export function rebound(x:number,energy:number){
  const patch=crestBand(1.27*x)
  const twist=crestBand(1.71*x)+.37*crestBand(4.44*x)
  const lean=crestBand(.83*x)+.22*crestBand(3.64*x)
  const tip=crestBand(8.7*x+.72*twist)
  const gust=crestBand(4.1*x+.43*lean)
  const height=2.19*Math.min(1.07,energy)*(.80+.14*patch+.18*gust+.105*tip)
  // Faster parcels shear away from the foot as the fan opens.
  return (u:number)=>({
    delay:.062+.12*(1-u)+.024*twist-.022*gust,
    life:.63+.17*u+.051*lean,
    apex:height*u,
    vx:(.19+.73*twist)*u+(.32+.54*gust)*u*u,
    vz:1.54+.45*lean+(.49+.56*patch)*u+(.29-.63*tip)*u*u,
  })
}

function bore(high:boolean){
  const rows=high?8:5,steps=high?16:10
  const pockets=columns*rows*4,count=pockets+columns*(steps+1)
  const phase=new Float32BufferAttribute(new Float32Array(count*4),4)
  const position=new Float32BufferAttribute(new Float32Array(count*3),3)
  const pool=new Float32BufferAttribute(new Float32Array(count*2),2)
  const parcel=new Float32BufferAttribute(new Float32Array(count*4),4)
  const indices=new Uint16Array((columns*rows+(columns-1)*steps)*6)
  const line=Array.from({length:columns},(_,i)=>{
    const x=BREAKER_EXTENT*(2*i/(columns-1)-1)
    const strike=strikePhase(x),lip=lipFromProfile(profileAtPhase(x,strike),x)
    const energy=Math.min(1.36,Math.sqrt(breakerEdge(x,0).impactEnergy/345))
    return {x,z:lip.z,h:lip.height,offset:breakerClock(x,0)-strike,energy}
  })
  let seed=32915
  const rand=()=> (seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296
  for(let i=0;i<columns;i++){
    const {x,z,h,offset,energy}=line[i]
    let centre=0,clock=0
    // Spread the narrowest strikes over a 70 cm radius before advection.
    for(let j=-10;j<=10;j++){
      const near=line[Math.max(0,Math.min(columns-1,i+j))],w=(11-Math.abs(j))/121
      centre+=w*near.z
      clock+=w*near.offset
    }
    // Draw the connected rebound first, then the pockets at its foot.
    // Negative spin marks sheet vertices. Adjacent strips share indices.
    const fan=rebound(x,energy)
    for(let j=0;j<=steps;j++){
      const v=pockets+j*columns+i
      const {delay,life,apex,vx,vz}=fan(j/steps)
      position.setXYZ(v,x,j/steps,apex)
      phase.setXYZW(v,z,h,offset,energy)
      pool.setXY(v,centre,clock)
      parcel.setXYZW(v,vx,vz,life,-delay)
      if(j<steps&&i<columns-1){
        indices.set([v,v+1,v+columns,v+1,v+columns+1,v+columns],6*(j*(columns-1)+i))
      }
    }
    for(let j=0;j<rows;j++){
      const k=j*columns+i
      const lateral=(j+rand())/rows-.5
      const lift=rand(),radius=.061+.103*rand(),spin=rand()
      indices.set([4*k,4*k+1,4*k+2,4*k+2,4*k+1,4*k+3],6*(steps*(columns-1)+k))
      for(let a=0;a<4;a++){
        const v=4*k+a
        position.setXYZ(v,x,2*(a%2)-1,2*Math.floor(a/2)-1)
        phase.setXYZW(v,z,h,offset,energy)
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

const roll=wgslFn(`fn surfRoll(q:vec3f,a:vec4f,pool:vec2f,r:vec4f,cycle:f32,t:f32,cam:mat4x4f,
  volume:texture_3d<f32>,smp:sampler)->vec4f{
  // The first air enters at the actual strike. Share momentum between
  // neighbouring columns as the bore rolls off the rebounding pool.
  let since=(fract(cycle+a.z+.5)-.5)*${BREAKER_PERIOD}.;
  let nearby=(fract(cycle+pool.y+.5)-.5)*${BREAKER_PERIOD}.;
  if(r.w<0.){
    let life=r.z;
    let elapsed=clamp(since+r.w,0.,life);
    let span=4.*elapsed*(1.-elapsed/life)/life;
    let y=q.z*span;
    let z=elapsed*(r.y-.74*elapsed);
    let fold=textureSampleLevel(volume,smp,vec3f(.75*q.x,.57*q.y-.41*elapsed,.33*elapsed),0.);
    let buckle=span*q.y*(fold.grb-.5)*vec3f(.23,.19,.26);
    let point=vec3f(q.x+r.x*elapsed,y+.035,a.x+.22+z)+buckle;
    let opacity=smoothstep(.0,.072,elapsed)*(1.-smoothstep(.14,.50,elapsed/life));
    return vec4f(point,opacity*smoothstep(1.56,3.75,distance(point.xz,cam[3].xz)));
  }
  let age=mix(since,nearby,.84*smoothstep(.0,.34,since));
  if(age<0. || age>1.43){return vec4f(q.x,-1.,a.x,0.);}
  let u=age;
  let build=smoothstep(0.,.058,u);
  let energy=build*exp(-.93*u)*a.w*(1.-smoothstep(.63,1.43,u));
  let st=vec3f(q.x*.34-.057*u,cycle*.17+u*.36,.29*r.x-.24*u);
  let plume=textureSampleLevel(volume,smp,st,0.)-.5;
  let eddy=textureSampleLevel(volume,smp,st*2.61+.19*plume.rga,0.)-.5;
  let spin=6.28*r.w+u*(5.4+2.7*r.y);
  let turn=vec2f(sin(spin),cos(spin));
  let front=exp(-13.*(r.x-.19)*(r.x-.19));
  let jet=front*max(0.,u-.064)*max(0.,.84-u)*5.34;
  let run=.26+u*(1.97-.39*u);
  let z=mix(a.x,pool.x,.84*build)+run*build+r.x*(1.12+.62*u)*build
    +.47*plume.a+.28*eddy.r+.24*turn.x*energy;
  let x=q.x+.23*plume.g+.17*eddy.b+.17*u*(r.w-.38);
  let p=vec2f(x,z);
  var swell=vec3f(0.);
  ${swellWGSL('reef')}
  let sea=swell.x*(1.-smoothstep(-3.,5.5,z));
  let crest=exp(-7.*r.x*r.x);
  // Keep a continuous band at the waterline below the turning lobes.
  let foot=1.-smoothstep(.16,.39,r.y);
  let lift=(.42+.43*r.y+.63*plume.r+.34*eddy.g+.19*turn.y)*crest;
  let y=sea+energy*(mix(lift+jet*(.28+.54*r.y),.108,foot)+max(.0,-sea))-.034+.036*eddy.a;
  let center=vec3f(x,y,z);
  let depth=dot(cam[3].xyz-center,cam[2].xyz);
  // Seen along the peel, many distant columns cover the same pixels.
  // Thin adjacent rows in stages, exchanging projected area for density.
  // Source-space parity keeps the same survivors through a camera move.
  let column=round((q.x/${BREAKER_EXTENT}.+1.)*${(columns-1)/2});
  let row=floor(8.*(r.x+.5));
  let first=smoothstep(2.4,6.3,depth);
  let second=smoothstep(6.3,13.,depth);
  let parity=(column+row)%2.;
  let group=(floor(column*.5)+row)%2.;
  let keep=1.-select(second*group,first,parity>.5);
  if(keep<=0. || depth<.13){return vec4f(center,0.);}
  let radius=keep*min(.127*depth,r.z*(.76+1.04*energy+.52*crest));
  let alpha=build*(1.-smoothstep(.65,1.43,age))*saturate(a.y*.74)*smoothstep(.13,.73,depth);
  let width=radius*(1.+.39*u);
  let height=radius*(.49+.81*energy);
  // The opacity ramp vanishes at every corner below this level.
  if(y+abs(cam[0].y)*width+abs(cam[1].y)*height<sea-.08){return vec4f(center,0.);}
  let pos=center+cam[0].xyz*q.y*width+cam[1].xyz*q.z*height;
  let weight=1.+.67*first+1.12*second;
  return vec4f(pos,alpha*weight*smoothstep(-.08,.095,pos.y-sea));
}`)

const churn=(high:boolean)=>wgslFn(`fn surfChurn(p:vec3f,q:vec3f,cam:mat4x4f,age:f32,r:vec4f,strength:f32,foam:f32,
  volume:texture_3d<f32>,smp:sampler,sun:vec3f,key:vec3f,tint:vec3f)->vec4f{
  if(strength<.001){return vec4f(0.);}
  if(r.w<0.){
    // The film drains from its leading edge. Advect folds up the
    // sheet and open holes between narrow, longer-lived ridges.
    let u=q.y;
    let run=vec3f(q.x*.66+.092*sin(6.*u+q.x),u*.66-.72*age,.27*age);
    let fold=textureSampleLevel(volume,smp,run,0.);
    let lace=textureSampleLevel(volume,smp,run*vec3f(3.1,1.76,2.)+.18*fold.grb,0.);
    let grain=textureSampleLevel(volume,smp,run*12.+.27*lace.gra,0.);
    let body=(fold.g-.5)*.69+(lace.r-.5)*.84+.64*(grain.b-.58);
    let tear=smoothstep(.52,1.37,p.y);
    let limit=.98-u+1.12*body-.42*age+tear*(grain.g-.61);
    let density=smoothstep(-.09,.34,limit)*(1.-smoothstep(.54,.89,u));
    let light=vec3f(.32,.48,.54)+key*(.32+.47*fold.r+.41*body);
    return vec4f(light,saturate(foam*strength*density*(1.-.94*tear)));
  }
  let rr=dot(q.yz,q.yz);
  if(rr>=1.){return vec4f(0.);}
  let path=sqrt(1.-rr);
  let view=cam[2].xyz;
  let slice=cam[0].xyz*q.y+cam[1].xyz*q.z+view*path;
  let seed=vec3f(.41*q.x,1.7*r.w,.42*r.x)+vec3f(-.05,.28,-.36)*age;
  let spin=(5.4+2.7*r.y)*age;
  let c=cos(spin);
  let s=sin(spin);
  let swirlAxis=vec3f(slice.x,c*slice.y+s*slice.z,c*slice.z-s*slice.y);
  let st=seed+.232*swirlAxis;
  let cell=textureSampleLevel(volume,smp,st,0.);
  let swirl=st*3.4+.14*cell.rga;
  let tuft=textureSampleLevel(volume,smp,swirl,0.);
  let grain=textureSampleLevel(volume,smp,swirl*4.9+.22*tuft.bgr,0.);
  let mass=.83*cell.r+.37*tuft.g+.39*(grain.a-.5)+.33*(grain.r-.5);
  let density=smoothstep(.16,.53,mass-.63*rr);
  if(density<.004){return vec4f(0.);}
  let optical=foam*strength*4.7*path*density;
  // Advect a common shadow field with the bore. Overlapping pockets
  // share the same hollows even when the camera looks along the crest.
  let plume=p-vec3f(.09,.34,1.74)*age+.065*slice;
  let bank=textureSampleLevel(volume,smp,plume*.33,0.);
  let shade=${high?'textureSampleLevel(volume,smp,plume*.33+sun*.064,0.)':'bank'};
  let rim=textureSampleLevel(volume,smp,swirl+.18*sun,0.);
  let relief=2.45*(bank.r-shade.r)+1.27*(bank.g-.5)+.54*(cell.r-.5);
  let cover=max(0.,.83-p.y+.96*(shade.a-.5)-relief);
  let facing=saturate(.49+.31*slice.y+.23*dot(slice,sun)+.7*relief+.43*(tuft.g-rim.g));
  let scatter=exp(-1.65*cover)*(.14+.86*facing);
  let fill=mix(tint*.13+vec3f(.084,.135,.186),vec3f(.46,.57,.63),
    saturate(.18+.28*path+.34*facing-.52*cover));
  let light=fill+key*scatter*(.88+.31*pow(saturate(dot(-view,sun)),6.));
  let wet=light*(.76+.48*grain.g+.22*(grain.b-.7));
  return vec4f(wet/(1.+.34*wet),1.-exp(-optical));
}`)

export function createWhitewater(scene:Scene,lighting?:WaterLightingOptions,high=true,shelf?:SurfPool){
  const texture=noiseVolume(48),volume=texture3D(texture)
  const live=bindLighting(lighting)
  const sample={volume,smp:volume}
  const cycle=uniform(0),foam=uniform(1),t=uniform(0)
  const data=attribute('borePhase','vec4')
  const pool=attribute('poolStrike','vec2')
  const r=attribute('parcel','vec4')
  const position=roll({q:positionGeometry,a:data,r,pool,cam:cameraWorldMatrix,cycle,t,...sample}) as Node<'vec4'>
  const color=churn(high)({p:positionWorld,q:varying(positionGeometry),cam:cameraWorldMatrix,r:varying(r).setInterpolation('flat'),
    key:live?.key??vec3(1,.92,.78),sun:live?.sun??vec3(...SUN.reef).normalize(),tint:live?.scatter??vec3(.046,.27,.29),
    age:varying(cycle.add(pool.y).add(.5).fract().sub(.5).mul(BREAKER_PERIOD)),strength:varying(position.w),foam,...sample}) as Node<'vec4'>
  const white=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide})
  white.forceSinglePass=true
  white.positionNode=position.xyz
  white.colorNode=color.xyz
  // The centre plane of a pocket can cut the rising pool. Fade its
  // bottom into the same entrained footprint before depth clips the quad.
  const clearance=shelf?positionWorld.y.sub(shelf.offset(positionWorld.xz)):positionWorld.y
  white.maskNode=clearance.greaterThan(-.035)
  white.opacityNode=color.w.mul(clearance.smoothstep(-.035,.22))
  const roller=new Mesh(bore(high),white)
  roller.name='Breaking foam roller'
  roller.frustumCulled=false
  roller.renderOrder=4
  scene.add(roller)
  return {
    volume,
    update(phase:number,amount:number,swellTime:number){
      t.value=swellTime
      cycle.value=phase
      foam.value=amount
      roller.visible=amount>0
    },
    dispose(){
      roller.removeFromParent()
      roller.geometry.dispose()
      roller.material.dispose()
      texture.dispose()
    },
  }
}
