import {StorageBufferAttribute,Vector3,type Node} from 'three/webgpu'
import {Fn,storage,uint,uniform,vec3,vec4,wgslFn} from 'three/tsl'
import {column} from './ellipsoids.js'
import {stepSeconds,validTriple,type Impactor,type Triple} from './model.js'
import type {createReactionMeter} from './reaction.js'

export interface GPUImpactorOptions {
  /** Mass in kilograms. Default 650. */
  mass?:number
  /** Initial velocity in m/s. Magnitude at most 5. */
  velocity?:Triple
  /** Velocity decay rate per second. Default .36. */
  damping?:number
  /** Fraction of incoming wall-normal speed retained. Default .18. */
  restitution?:number
  /** Fluid acceleration limit in m/s². Default 60. */
  maxAcceleration?:number
}

export function bodyParameters(options:GPUImpactorOptions){
  if(!options||typeof options!=='object'||Array.isArray(options))throw RangeError('Expected GPU body settings')
  const {mass=650,velocity=[0,0,0],damping=.36,restitution=.18,maxAcceleration=60}=options
  if(!validTriple(velocity)||Math.hypot(...velocity)>5||
    ![mass,damping,restitution,maxAcceleration].every(Number.isFinite)||
    mass<.001||mass>1e9||damping<0||restitution<0||restitution>1||
    maxAcceleration<=0||maxAcceleration>1e6)throw RangeError('Invalid GPU body settings')
  return {mass,velocity,damping,restitution,maxAcceleration}
}

// Position clamping and restitution are separate. Particles see the
// achieved boundary velocity even when the sphere bounces off a wall.
const predict=wgslFn(`fn advanceSphere(p:vec4f,v:vec3f,kick:vec3f,dv:vec3f,
    extent:vec3f,center:vec3f,settings:vec4f)->mat4x4f{
  let velocity=(v+kick+dv)*settings.y;
  let limited=velocity*min(1.,5./max(1e-7,length(velocity)));
  let trial=p.xyz+settings.x*limited;
  let q=clamp(trial,center-extent,center+extent);
  let bounce=select(limited,-limited*settings.z,trial!=q);
  return mat4x4f(vec4f(q,p.w),vec4f(bounce,0.),vec4f((q-p.xyz)/settings.x,0.),vec4f(0.));
}`)
const respond=wgslFn(`fn correctSphere(v:vec3f,impulse:vec3f,invMass:f32,cap:f32)->vec4f{
  let delta=impulse*invMass;
  let finalV=v+delta*min(1.,cap/max(1e-7,length(delta)));
  return vec4f(finalV*min(1.,5./max(1e-7,length(finalV))),0.);
}`)

export function gpuSphere(options:ReturnType<typeof bodyParameters>,meter:ReturnType<typeof createReactionMeter>,
  scratch:StorageBufferAttribute,initial:Impactor,spacing:number,gravityStep:Node<'vec3'>,
  box?:{center:Triple;half:Triple}){
  const {mass,velocity,damping,restitution,maxAcceleration}=options
  const {x,y,z,radius}=initial
  const origin=box?.center??[0,0,0]
  const center=box?vec3(0):vec3(0,2,0)
  const half=box?.half??[3,2,2]
  const extents=vec3(...half).sub(radius+spacing).max(0)
  const settings=vec4(stepSeconds,Math.exp(-damping*stepSeconds),restitution,0)
  const kick=uniform(new Vector3())
  // Preserve the eight-binding limit in the final aerated pressure pass.
  // A single invocation publishes local pose and contact velocity in the
  // four vec2 slots beyond all particle multipliers and impulse histories.
  const offset=scratch.count-4
  scratch.setXY(offset,x,y);scratch.setXY(offset+1,z,radius)
  const slot=(i:number)=>meter.history.element(uint(offset+i))
  const ball=vec4(slot(0),slot(1)),move=vec3(slot(2),slot(3).x)
  const state=new StorageBufferAttribute(new Float32Array([
    x+origin[0],y+origin[1],z+origin[2],radius,...velocity,0,0,0,0,0,
  ]),4)
  const data=storage(state,'vec4')
  const advance=Fn(()=>{
    const result=(predict(ball,data.element(uint(1)).xyz,kick,gravityStep,extents,center,settings) as Node<'mat4'>).toVar()
    const pos=(column(result,uint(0)) as Node<'vec4'>).toVar()
    const speed=(column(result,uint(2)) as Node<'vec4'>).toVar()
    slot(0).assign(pos.xy);slot(1).assign(pos.zw)
    slot(2).assign(speed.xy);slot(3).assign(speed.zw)
    data.element(uint(0)).assign(vec4(pos.xyz.add(vec3(...origin)),radius))
    data.element(uint(1)).assign(column(result,uint(1)) as Node<'vec4'>)
  })().compute(1).setName('Advance GPU sphere')
  const correct=Fn(()=>{
    const impulse=meter.sumImpulse().toVar()
    const v=data.element(uint(1))
    v.assign(respond(v.xyz,impulse,1/mass,maxAcceleration*stepSeconds) as Node<'vec4'>)
    data.element(uint(2)).assign(vec4(impulse,stepSeconds))
  })().compute(1).setName('Correct GPU sphere')
  function apply(x:number,y:number,z:number){
    const v=kick.value
    if(!(Math.hypot(x,y,z)<=1e12))throw RangeError('Invalid body impulse')
    v.set(v.x+x/mass,v.y+y/mass,v.z+z/mass)
  }
  return {state,advance,correct,ball,move,apply,clear:()=>kick.value.setScalar(0)}
}
