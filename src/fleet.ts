import { Vector4 } from 'three/webgpu'
import { uniform } from 'three/tsl'
import type { BoatState } from './interaction.js'

/** Entries have stable indices. Leave a null hole when removing a hull. */
export type BoatInput = BoatState | null | readonly (BoatState|null)[]

export function boatAt(input:BoatInput,i:number):BoatState|null{
  if(!input)return null
  return 'x' in input ? (i===0?input:null) : input[i]??null
}

export function checkCapacity(n:number){
  if(!Number.isInteger(n)||n<1||n>8)throw RangeError(`hullCapacity=${n} must be an integer in [1,8]`)
  return n
}

/** One uniform per hull. During a catch-up, sample each path independently
 * at tick time. A missing hull or a large jump starts a fresh track. */
export class WakeSlots{
  readonly uniforms
  private readonly previous:Vector4[]
  private readonly connected:Uint8Array
  constructor(readonly capacity:number){
    checkCapacity(capacity)
    this.uniforms=Array.from({length:capacity},()=>uniform(new Vector4(0,0,0,0)))
    this.previous=Array.from({length:capacity},()=>new Vector4())
    this.connected=new Uint8Array(capacity)
  }
  validate(input:BoatInput){
    if(input&& !('x' in input)&&input.length>this.capacity)throw RangeError('Too many hulls for hullCapacity')
    for(let i=0;i<this.capacity;i++){
      const b=boatAt(input,i)
      if(b && !(Number.isFinite(b.x)&&Number.isFinite(b.z)&&Number.isFinite(b.vx)&&Number.isFinite(b.vz)))
        throw RangeError('Invalid boat at slot '+i)
    }
  }
  sample(input:BoatInput,back:number){
    for(let i=0;i<this.capacity;i++){
      const b=boatAt(input,i),last=this.previous[i],v=this.uniforms[i].value
      if(!b){v.set(0,0,0,0);continue}
      v.set(b.x,b.z,b.vx,b.vz)
      if(back>0&&this.connected[i]&&Math.hypot(b.x-last.x,b.z-last.y)<4)v.lerp(last,back)
    }
  }
  finish(input:BoatInput){
    for(let i=0;i<this.capacity;i++){
      const b=boatAt(input,i)
      if(b)this.previous[i].set(b.x,b.z,b.vx,b.vz)
      this.connected[i]=b?1:0
    }
  }
}
