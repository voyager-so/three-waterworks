import {Vector3,type WebGPURenderer} from 'three/webgpu'
import type {createParticleField} from './field.js'
import {stepSeconds,validTriple,type Triple} from './model.js'
import type {ParticleReaction} from './reaction.js'

export interface ImpactorBodyOptions {
  /** Kilograms. Default 650 kg for the approximately 1 m³ impactor. */
  mass?:number
  /** Starting velocity, m/s. */
  velocity?:Triple
  /** Uniform acceleration on the body and liquid in m/s². */
  gravity?:Triple
  /** Fraction of normal speed retained on contact with a tank limit. */
  restitution?:number
  /** Velocity damping in inverse seconds. */
  damping?:number
  /** Maximum age of the start of an accepted interval in simulation seconds. */
  maxAge?:number
  /** Safety cap on fluid-induced acceleration, in m/s². */
  maxAcceleration?:number
  /** Distribute each impulse across as many fixed ticks as it sampled.
   * Reduces low-frequency velocity jitter at the cost of added lag. */
  distribute?:boolean
}

/** A bounded delayed-feedback example for games, with a single 16-byte
 * readback in flight. Owns stepping and sphere targets, borrows the field.
 * Call body.step instead of field.step. No wait in the frame loop. */
export function createImpactorBody(field:ReturnType<typeof createParticleField>,{
  mass=650,velocity=[0,0,0],gravity=[0,-9.81,0],restitution=.18,damping=.36,
  maxAge=.1,maxAcceleration=60,distribute=false,
}:ImpactorBodyOptions={}){
  if(!field.reaction||field.time!==0)throw Error('Expected a fresh particle field with reaction enabled')
  if(!validTriple(velocity)||Math.hypot(...velocity)>5||!validTriple(gravity)||Math.hypot(...gravity)>100||
    ![mass,restitution,damping,maxAge,maxAcceleration].every(Number.isFinite)||
    mass<.001||mass>1e9||restitution<0||restitution>1||damping<0||
    maxAge<stepSeconds||maxAge>1||maxAcceleration<=0)throw RangeError('Invalid impactor body settings')
  const v=new Vector3(...velocity),g=new Vector3(...gravity),dv=new Vector3(),target=new Vector3()
  const pendingDV=distribute?Array.from({length:Math.ceil(maxAge/stepSeconds)},()=>new Vector3()):null
  let cursor=0
  const decay=Math.exp(-damping*stepSeconds)
  let carry=0,clock=0,accepted=0,expired=0,last=0,disposed=false
  let sample:ParticleReaction|null=null,lastReaction:ParticleReaction|null=null,reading:Promise<void>|null=null,error:Error|undefined
  field.setGravity(...gravity)
  function check(){
    if(disposed)throw Error('Impactor body disposed')
    if(error)throw error
    if(clock!==field.time)throw Error('The impactor body must own field stepping')
  }
  function consume(){
    if(!sample)return
    const packet=sample
    const {time,duration,impulse}=packet
    sample=null
    if(time<=last||time-duration<last-1e-9||clock-time+duration>maxAge+1e-9){
      expired++
      return
    }
    // A complete momentum increment, already integrated over the sample.
    // Split it into equal pieces when requested. A ring preserves remaining
    // pieces if a smaller packet arrives early at a changing display rate.
    dv.set(...impulse).divideScalar(mass).clampLength(0,maxAcceleration*duration)
    if(pendingDV){
      const n=Math.round(duration/stepSeconds)
      for(let i=0;i<n;i++)pendingDV[(cursor+i)%pendingDV.length].addScaledVector(dv,1/n)
    }else v.add(dv)
    lastReaction=packet
    accepted++
    last=time
  }
  function step(renderer:WebGPURenderer,dt:number){
    check()
    if(!Number.isFinite(dt)||dt<0||dt>1)throw RangeError('Invalid body interval')
    if(!renderer.hasInitialized())throw Error('Initialize the renderer before stepping the impactor body')
    const start=clock
    carry+=dt
    while(carry+1e-12>=stepSeconds){
      consume()
      if(pendingDV){
        v.add(pendingDV[cursor])
        pendingDV[cursor].setScalar(0)
        cursor=(cursor+1)%pendingDV.length
      }
      v.addScaledVector(g,stepSeconds).multiplyScalar(decay).clampLength(0,5)
      const p=field.impact()
      target.set(p.x,p.y,p.z).addScaledVector(v,stepSeconds)
      field.setImpactor(target.x,target.y,target.z)
      field.step(renderer,stepSeconds)
      const next=field.impact()
      for(const axis of ['x','y','z'] as const){
        if((target[axis]-next[axis])*Math.sign(v[axis])>1e-9)v[axis]*=-restitution
      }
      carry=Math.max(0,carry-stepSeconds)
      clock=field.time
    }
    if(start!==clock&&!reading){
      reading=field.readReaction(renderer).then(result=>{
        if(!disposed)sample=result
      }).catch(e=>{
        error=e instanceof Error?e:Error(String(e))
      }).finally(()=>{reading=null})
    }
  }
  return {
    step,
    get time(){return clock},
    /** Last interval applied to the body, before the response limit. */
    get lastReaction(){return lastReaction},
    get pending(){return reading},
    get velocity():Triple{return v.toArray()},
    get accepted(){return accepted},
    get expired(){return expired},
    get error(){return error},
    applyImpulse(x:number,y:number,z:number){
      check()
      if(!(Math.hypot(x,y,z)<=1e12))throw RangeError('Invalid body impulse')
      v.addScaledVector(dv.set(x,y,z),1/mass).clampLength(0,5)
    },
    dispose(){
      if(disposed)return
      disposed=true
      sample=null
      field.releaseImpactor()
    },
  }
}
