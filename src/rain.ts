import { type WebGPURenderer,
  DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  MeshBasicNodeMaterial, PlaneGeometry, type Node,
} from 'three/webgpu'
import {
  attribute, float, cameraPosition, cameraProjectionMatrix, cameraWorldMatrix,
  positionGeometry, positionWorld, uniform, uv, varying, vec2, vec3, vec4, viewportSize, wgslFn,
} from 'three/tsl'
import {lightSpray,type WaterLightingOptions} from './lighting.js'

export interface RainOptions {
  /** Apply the shared sun tint to airborne drops. */
  lighting?:WaterLightingOptions
  /** Fraction of a downpour, [0,1]. */
  intensity?:number
  /** Horizontal droplet velocity in x,z, metres/second. */
  wind?:readonly [number,number]
  /** Max simultaneous trails in a 36m camera-centred volume. */
  capacity?:number
  /** Opt in to distant sheet lightning. Off by default. */
  lightning?:boolean
}

function validateIntensity(v:number){
  if(!Number.isFinite(v)||v<0||v>1)throw new RangeError('Invalid rain intensity')
}

// World-locked periodic volume. Wrap only where the edge has faded out.
// Project a physical filament across the velocity, widening subpixel trails
// to a filtered pixel while reducing their opacity by the coverage ratio.
const rainVertex = wgslFn(`fn rainVertex(
  q:vec3f, seed:vec4f, t:f32, eye:vec3f, camera:mat4x4f, wind:vec2f, focal:f32
) -> vec4f {
  let speed=6.6+3.3*seed.w;
  let gust=wind*(.92+.16*seed.x)+.34*(seed.xy-.5);
  let v=vec3f(gust.x,-speed,gust.y);
  let d=36.*(fract(seed.xyz+(t*v-eye)/36.+.5)-.5);
  let dist=length(d);
  let surface=smoothstep(-.31,.28,eye.y+d.y);
  let gate=surface*smoothstep(.8,2.4,dist)*(1.-smoothstep(12.,17.8,dist));
  let axis=cross(v,d);
  let widthAxis=axis*inverseSqrt(max(.00001,dot(axis,axis)));
  let depth=abs(dot(d,camera[2].xyz));
  let physical=.003+.009*seed.w*seed.w;
  let width=max(physical,1.94*depth/max(focal,1.));
  let tail=(.011+.012*seed.w)*v;
  let pos=eye+d+(tail*q.y+widthAxis*(width*q.x))*gate;
  let transmission=exp(-.071*dist);
  return vec4f(pos,gate*transmission*physical/width);
}`)

// Four nearest lattice sites suffice: scatter centres by ±.24 cells,
// then limit the ring radius to .73 cells. Regenerate sites only between
// impulses. Evaluate derivatives before leaving the filtered footprint.
const rings = wgslFn(`fn rainRings(
  state:vec4f, world:vec3f, eye:vec3f, t:f32, rate:f32
) -> vec4f {
  let p=world.xz;
  let pixel=max(length(dpdx(p)),length(dpdy(p)));
  let visible=(1.-smoothstep(.012,.057,pixel))*(1.-smoothstep(9.,17.,distance(world,eye)));
  if(visible<=0. || rate<=0.){return state;}
  let grid=p*3.75;
  let base=floor(grid);
  var slope=vec2f(0.);
  for(var i=0u;i<4u;i++){
    let site=base+vec2f(f32(i&1u),f32(i>>1u));
    var h=fract(site.xyx*vec3f(.1031,.1030,.0973)+.123);
    h+=dot(h,h.yzx+33.33);
    let seed=fract((h.xxy+h.yzz)*h.zyx);
    let time=t*(1.64+.91*seed.y)+seed.x;
    let jitter=fract(seed.yz+floor(time)*vec2f(.38197,.75488))-.5;
    let age=fract(time);
    let delta=grid-site-.48*jitter;
    let radius=length(delta);
    let offset=radius-(.031+.534*age);
    let pulse=offset*21.*exp(-184.*offset*offset);
    let echo=(offset+.15)*17.*exp(-230.*(offset+.15)*(offset+.15));
    let envelope=(1.-smoothstep(.66,.72,radius))*smoothstep(0.,.055,age)*(1.-smoothstep(.28,1.,age));
    let hit=saturate(10.*(rate-seed.z)+.5)*min(1.,rate*8.);
    slope+=delta/max(radius,.052)*(pulse+.51*echo)*envelope*hit;
  }
  return vec4f(state.x,state.yz+slope*(.186*visible),state.w);
}`)

// Sample a wind-sheared rain curtain at two fixed distances down the
// sightline. Fixed stations prevent the pattern swimming over moving hulls.
const curtain=wgslFn(`fn rainCurtain(
  color:vec3f, eye:vec3f, p:vec3f, wind:vec2f, t:f32, rate:f32, flash:f32, sky:f32
)->vec3f{
  let distance=max(length(p-eye),.001);
  let dir=(p-eye)/distance;
  let range=mix(min(distance,200.),200.,sky);
  let shear=dir.xz+dir.y*wind*.122;
  let origin=eye.xz+eye.y*wind*.122-t*wind*.69;
  let a=origin+shear*35.;
  let b=origin+shear*91.;
  let density=.92+.15*sin(.17*a.x-.11*a.y)+.11*sin(.062*b.y+.13*b.x)
    +.047*sin(.66*a.y-.34*a.x)+.03*cos(.45*b.x+.71*b.y);
  let fade=1.-smoothstep(.04,.35,dir.y);
  let optical=max(0.,range-4.)*.009*rate*density*fade;
  let mist=vec3f(.178,.267,.32)+flash*vec3f(.52,.7,1.);
  return mix(color,mist,1.-exp(-optical));
}`)

/**
 * Add mesh to an untransformed scene and call update(renderer, seconds) before each
 * render. Apply surface() to the interpolated height/slope/foam node in the
 * fragment stage. Rings perturb optical slope only, preserving gameplay
 * elevation, foam, mass and the entire interaction budget.
 */
export function createRain({capacity=32768,intensity=.84,wind=[4.8,1.6],lightning=false,lighting}:RainOptions={}){
  if(!Number.isSafeInteger(capacity)||capacity<1||capacity>1048576)throw new RangeError('Invalid rain capacity')
  validateIntensity(intensity)
  if(wind.length!==2||wind.some(x=>!Number.isFinite(x)))throw new RangeError('Invalid rain wind')
  const drift=vec2(...wind)
  const rate=uniform(intensity), wetness=uniform(Math.sqrt(intensity))
  const flash=uniform(0), time=uniform(0)
  const quad=new PlaneGeometry()
  const geometry=new InstancedBufferGeometry()
  geometry.setIndex(quad.index)
  for(const [name,a] of Object.entries(quad.attributes))geometry.setAttribute(name,a)
  const seeds=new Float32Array(capacity*4)
  let state=673569
  for(let i=0;i<seeds.length;i++){
    state=(Math.imul(state,1664525)+1013904223)>>>0
    seeds[i]=state/4294967296
  }
  geometry.setAttribute('rainSeed',new InstancedBufferAttribute(seeds,4))
  geometry.instanceCount=Math.round(capacity*intensity)
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide})
  material.forceSinglePass=true
  const trail=rainVertex({
    q:positionGeometry,seed:attribute('rainSeed','vec4'),eye:cameraPosition,camera:cameraWorldMatrix,
    wind:drift,t:time,focal:viewportSize.y.mul(cameraProjectionMatrix.mul(vec4(0,1,0,0)).y).mul(.5),
  }) as Node<'vec4'>
  material.positionNode=trail.xyz
  const span=uv().sub(.5).mul(2)
  const profile=span.x.abs().oneMinus().pow(1.42).mul(span.y.pow2().oneMinus())
  material.opacityNode=profile.mul(varying(trail.w)).mul(.61)
  material.colorNode=vec3(.58,.73,.87).mul(flash.mul(2.8).add(1))
  lightSpray(material,lighting)
  const mesh=new Mesh(geometry,material)
  mesh.name='Wind-driven rain'
  mesh.frustumCulled=false
  mesh.renderOrder=7
  let disposed=false
  function update(t:number){
    if(!Number.isFinite(t))throw new RangeError('Invalid rain time')
    time.value=t
    // Soft, infrequent single pulses. Scrubbing and pause are deterministic.
    const phase=t-17*Math.floor(t/17)-6.2
    flash.value=lightning ? Math.exp(-phase*phase*42)*rate.value : 0
  }
  return {
    mesh,wetness,flash,
    get time(){return time.value},
    update(_renderer:WebGPURenderer,time:number){
      if(disposed)throw Error('Rain disposed')
      update(time)
    },
    /** Apply in linear space to match visibility on opaque scenery. */
    haze(color:Node<'vec3'>,sky=false){
      return curtain({color,eye:cameraPosition,p:positionWorld,wind:drift,t:time,rate,flash,sky:float(sky?1:0)}) as Node<'vec3'>
    },
    surface(s:Node<'vec4'>){
      return rings({state:s,world:positionWorld,eye:cameraPosition,t:time,rate}) as Node<'vec4'>
    },
    setIntensity(value:number){
      validateIntensity(value)
      rate.value=value
      wetness.value=Math.sqrt(value)
      geometry.instanceCount=Math.round(capacity*value)
      update(time.value)
    },
    setLightning(enabled:boolean){
      lightning=enabled
      update(time.value)
    },
    dispose(){
      if(disposed)return
      disposed=true
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
    },
  }
}
export type Rain = ReturnType<typeof createRain>
