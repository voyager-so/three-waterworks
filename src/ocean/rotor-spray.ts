import { type WebGPURenderer,
  DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial,
  PlaneGeometry, Vector2, Vector4, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraPosition, cameraWorldMatrix, float,
  positionGeometry, positionWorld, texture, texture3D, uniform, uv, varying,
  wgslFn,
} from 'three/tsl'
import { noiseVolume } from '../noise-volume.js'
import { localDisturbance } from '../spectral/local.js'
import type { createBluewater } from '../spectral/bluewater.js'
import type { InteractionField } from '../interaction.js'

type Sea=ReturnType<typeof createBluewater>
export interface RotorSprayOptions {
  interaction:InteractionField
  /** Wind speed in m/s and azimuth in radians from +X toward +Z. */
  windSpeed?:number
  direction?:number
}

// q spans [-1,1] on both axes. A curtain's horizontal coordinate is an
// azimuth and its vertical coordinate labels successively older parcels.
// The other two species are instantaneous cuts through the same flow.
const flow=wgslFn(`fn rotorParcel(
  q:vec2f,r:vec4f,s:vec4f,t:f32,ring:vec4f,drive:vec4f,wind:vec2f,kind:f32
)->vec4f{
  let sheet=kind<.5;
  let jet=kind>1.5;
  let theta=r.x*6.283185+select(0.,q.x*(.17+.29*r.z),sheet);
  let radial=vec2f(cos(theta),sin(theta));
  let side=vec2f(-radial.y,radial.x);
  let speed=drive.z;
  let power=smoothstep(4.,23.,speed);
  let lift=power*(1.76+2.85*s.y);
  let life=select(select(1.26+1.04*s.x,.48+1.5*r.w,sheet),max(.2,2.*lift/9.81),jet);
  let phase=select(fract(t/life+r.y),q.y*.5+.5,sheet);
  let age=phase*life;
  let birth=t-age;
  let chug=.55*sin(3.*theta+1.42*birth)+.26*sin(7.*theta-2.65*birth)+.19*cos(13.*theta+3.31*birth);
  let gust=sin(11.*theta-.86*birth+4.*s.w+.4*chug);
  // Match sampleDownwash's rotating three-lobed wall jet and pressure
  // pulse at the instant each parcel left the surface.
  let lobes=cos(3.*(theta-.62*birth));
  let luff=2.*radial.x*radial.y;
  let front=ring.z+ring.w*(.32*lobes+.18*luff+1.22*(r.z-.5));
  let pulse=sin(1.36*front-5.44*birth+lobes+.6*luff);
  let gustGain=.92+.18*pulse+.09*lobes;
  let pickup=ring.xy-drive.xy*age+radial*front;
  let alignment=dot(radial,wind)/max(1.,length(wind));
  let reach=speed*gustGain*(.35+.21*s.z+.08*chug);
  let roll=phase*(3.8+2.1*r.w)+.31*gust;
  let turn=(1.-cos(roll))*smoothstep(0.,.32,phase);
  let air=1.-exp(-1.64*age);
  var outward=reach*air/1.64+.68*power*sin(roll)*air;
  var height=power*(.37+.81*s.y+.32*chug)*turn+age*(.35+.52*r.z);
  var curl=.14*speed*air+.84*gust*turn;
  var fade=smoothstep(.0,.093,phase)*(1.-smoothstep(.51,1.,phase));
  var strength=power*gustGain*(.73+.32*chug+.13*alignment)*(.69+.38*s.z);
  if(jet){
    height=age*(lift-4.905*age);
    outward=reach*(1.-exp(-1.93*age))/1.93;
    curl=(.16*speed+1.83*(s.x-.5))*age;
    strength*=1.27;
  }else if(sheet){
    fade*=1.-smoothstep(.36,1.,abs(q.x));
    height-=.14*(1.-phase);
    strength*=.185;
  }else{
    strength*=.127;
    height+=.12+.29*gust;
  }
  let carry=wind*(age-air/1.64)*select(.64,.24,jet);
  let p=pickup+radial*outward+side*curl+carry;
  return vec4f(p.x,height,p.y,strength*fade*drive.w);
}`)

const place=wgslFn(`fn rotorSprite(
  q:vec2f,p:vec4f,r:vec4f,s:vec4f,t:f32,drive:vec4f,wind:vec2f,
  kind:f32,sea:f32,cam:mat4x4f
)->vec4f{
  let jet=kind>1.5;
  let lift=smoothstep(4.,23.,drive.z)*(1.76+2.85*s.y);
  let life=select(1.26+1.04*s.x,max(.2,2.*lift/9.81),jet);
  let age=life*fract(t/life+r.y);
  let radial=vec2f(cos(6.283185*r.x),sin(6.283185*r.x));
  let flow=radial*drive.z*.5*exp(-age*1.64)+vec2f(-radial.y,radial.x)*2.25+wind*.42;
  let velocity=vec3f(flow.x,select(1.3+cos(age*4.),lift-9.81*age,jet),flow.y);
  let d=vec2f(dot(cam[0].xyz,velocity),dot(cam[1].xyz,velocity));
  let axis=d/max(.001,length(d));
  let stretch=min(2.2,length(d)*select(.13,.17,jet));
  let xy=q+axis*dot(q,axis)*stretch;
  let mist=(.48+.76*s.w)*(.52+.56*age);
  let radius=select(mist,.007+.023*s.w*s.w,jet);
  let offset=select(vec3f(0.),(cam[0].xyz*xy.x+cam[1].xyz*xy.y)*radius,kind>.5);
  let world=vec3f(p.x,p.y+sea,p.z)+offset;
  let visible=smoothstep(.55,2.35,distance(cam[3].xyz,world));
  return vec4f(world,p.w*visible);
}`)

const vapor=wgslFn(`fn rotorVapor(
  q:vec2f,r:vec4f,t:f32,kind:f32,p:vec3f,eye:vec3f,wind:vec2f,volume:texture_3d<f32>,smp:sampler
)->vec2f{
  let sheet=kind<.5;
  let u=q*2.-1.;
  let dist=select(dot(u,u),0.,sheet);
  // The near and far folds of a zero-thickness curtain stack along
  // its silhouette. Suppress grazing overlaps in both camera passes.
  let area=cross(dpdx(p),dpdy(p));
  let facing=abs(dot(area,normalize(eye-p)))*inverseSqrt(max(1.e-18,dot(area,area)));
  let silhouette=select(1.,smoothstep(.06,.57,facing),sheet);
  if(dist>=1.){discard;}
  let stretch=select(vec2f(.24,.19),vec2f(.77,.54),sheet);
  let scroll=select(vec2f(.013,.027),vec2f(.044,.176),sheet);
  let coord=vec3f(u*stretch+r.xy*7.-scroll*t,r.w*3.21+t*.092);
  let base=textureSampleLevel(volume,smp,coord,0.);
  let warp=textureSampleLevel(volume,smp,coord*2.28+.098*base.xyz,0.);
  let billow=.48*base.x+.31*base.y+.21*warp.x+.12*(base.w-.5);
  // A wind-advected world field breaks up long stretches of the
  // folded mesh. The sprite noise still travels with each parcel.
  var density=billow;
  if(sheet){
    let pos=vec3f(p.xz-.38*wind*t,p.y-.26*t);
    let gust=textureSampleLevel(volume,smp,pos*.179+.072*warp.xyz,0.);
    density+=.51*(gust.x-.5)+.31*(gust.y-.5);
  }
  let opacity=silhouette*smoothstep(.33,.71,density)*(.35+.88*warp.y+.17*warp.z);
  let edge=1.-smoothstep(.035,1.,dist);
  return vec2f(opacity*edge,.64+.36*base.z+.31*warp.x);
}`)

const light=wgslFn(`fn rotorLight(
  p:vec3f,eye:vec3f,sun:vec3f,key:vec3f,kind:f32
)->vec3f{
  let ray=normalize(p-eye);
  let angle=saturate(dot(ray,sun));
  let rim=pow(angle,7.);
  let forward=pow(angle,39.);
  let cover=smoothstep(-.08,2.8,p.y);
  let phase=.69+.34*cover+1.27*rim+2.15*forward;
  let ambient=vec3f(.19,.31,.45)*(.74+.32*cover);
  let lit=key*phase+ambient;
  return lit*select(1.,1.46+.95*rim,kind>1.5);
}`)

function seeds(count:number,salt:number,azimuth=false){
  const out=new InstancedBufferAttribute(new Float32Array(count*4),4)
  let state=salt
  const random=()=> (state=Math.imul(state,1664525)+1013904223>>>0)/4294967296
  for(let i=0;i<count;i++)out.setXYZW(i,azimuth?(i+random())/count:random(),random(),random(),random())
  return out
}

/** GPU spray for a single rotor. Update after stepping the interaction
 * field and evolving the ocean. All inputs are borrowed. */
export function createRotorSpray(scene:Scene,sea:Sea,{interaction:pool,...options}:RotorSprayOptions){
  const {windSpeed=7,direction=Math.PI/2-.8}=options
  if(!Number.isFinite(windSpeed)||windSpeed<0||!Number.isFinite(direction))throw RangeError('Invalid rotor wind')
  const wind=uniform(new Vector2(Math.cos(direction)*windSpeed,Math.sin(direction)*windSpeed))
  const ring=uniform(new Vector4()),drive=uniform(new Vector4()),t=uniform(0)
  const noise=noiseVolume(),volume=texture3D(noise)
  function layer(type:number,count:number,name:string){
    const plane=new PlaneGeometry(2,2,type===0?32:1,type===0?19:1)
    const geometry=new InstancedBufferGeometry()
    geometry.setIndex(plane.index)
    geometry.setAttribute('position',plane.attributes.position)
    geometry.setAttribute('uv',plane.attributes.uv)
    geometry.setAttribute('rotorSource',seeds(count,1729+type,true))
    geometry.setAttribute('rotorFlow',seeds(count,891+type))
    geometry.instanceCount=count
    const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
    if(type===0){material.side=DoubleSide;material.forceSinglePass=true}
    const r=attribute('rotorSource','vec4'),s=attribute('rotorFlow','vec4')
    const q=positionGeometry.xy
    const args={q,r,s,t,ring,drive,wind,kind:float(type)}
    const p=flow(args) as Node<'vec4'>
    const sample=(i:number,xz:Node<'vec2'>)=>{
      const {shape,length,size}=sea.waves.bands[i]
      return texture(shape,xz.div(length).add(.5/size)).level(float(0))
    }
    const at=p.xz.sub(sample(0,p.xz).xz)
    const elevation=sample(0,at).y.add(sample(1,at).y).add(localDisturbance(pool,p.xz).x)
    const particle=place({q,r,s,t,drive,wind,kind:args.kind,p,sea:elevation,cam:cameraWorldMatrix}) as Node<'vec4'>
    material.positionNode=particle.xyz
    const lit=light({p:positionWorld,eye:cameraPosition,sun:sea.sky.sun,key:sea.sky.sunColor,kind:args.kind}) as Node<'vec3'>
    if(type===2){
      material.colorNode=lit
      material.opacityNode=varying(particle.w).mul(uv().sub(.5).length().mul(2).oneMinus().max(0).pow(1.18)).min(1)
    }else{
      // Wave-relative clearance works for both the multisampled main
      // camera and the single-sample planar reflection pass.
      const gap=varying(particle.y.sub(elevation))
      const profile=vapor({q:uv(),r:varying(r),t,p:positionWorld,eye:cameraPosition,wind,kind:args.kind,volume,smp:volume}) as Node<'vec2'>
      material.colorNode=lit.mul(profile.y)
      material.opacityNode=varying(particle.w).mul(profile.x).mul(gap.smoothstep(0,type===0?.21:.63)).min(1)
    }
    const mesh=new Mesh(geometry,material)
    mesh.name=name
    mesh.visible=false
    mesh.frustumCulled=false
    mesh.renderOrder=6+type
    scene.add(mesh)
    return mesh
  }
  const layers=[layer(0,46,'Rotor vapor curtains'),layer(1,2360,'Rotor mist'),layer(2,24576,'Rotor spray')]
  let disposed=false
  return {
    mesh:layers[0],objects:layers,
    get time(){return t.value},
    update(_renderer:WebGPURenderer,seconds:number,{enabled=true}:{enabled?:boolean}={}){
      if(disposed)throw Error('Rotor spray disposed')
      if(!Number.isFinite(seconds))throw RangeError('Invalid rotor time')
      const f=pool.downwash
      const visible=!!f&&enabled&&f.intensity>0&&f.airSpeed>4
      for(const mesh of layers)mesh.visible=visible
      t.value=seconds
      if(!f||!visible)return
      ring.value.set(f.x,f.z,f.radius,f.width)
      drive.value.set(f.vx,f.vz,f.airSpeed,Math.min(1,f.intensity))
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const mesh of layers){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
      noise.dispose()
    },
  }
}
