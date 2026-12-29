import { Vector2, Vector4 } from 'three/webgpu'
import { uniform } from 'three/tsl'
import type { BoatState } from './interaction.js'

/** Entries have stable indices. Leave a null hole when removing a hull. */
export type BoatInput = BoatState | null | readonly (BoatState|null)[]

export function boatAt(input:BoatInput,i:number):BoatState|null{
  if(!input)return null
  return 'x' in input ? (i===0?input:null) : input[i]??null
}

const validLoad=(v:number)=>Number.isFinite(v)&&v>=0&&v<=1

export function checkCapacity(n:number){
  if(!Number.isInteger(n)||n<1||n>8)throw RangeError(`hullCapacity=${n} must be an integer in [1,8]`)
  return n
}

/** Pose and load per hull. During a catch-up, sample each path independently
 * at tick time. A missing hull or a large jump starts a fresh track. */
export class WakeSlots{
  readonly uniforms
  readonly loads
  private readonly priorLoad:Vector2[]
  private readonly previous:Vector4[]
  private readonly connected:Uint8Array
  constructor(readonly capacity:number){
    checkCapacity(capacity)
    this.uniforms=Array.from({length:capacity},()=>uniform(new Vector4(0,0,0,0)))
    this.loads=Array.from({length:capacity},()=>uniform(new Vector2(1,1)))
    this.priorLoad=Array.from({length:capacity},()=>new Vector2(1,1))
    this.previous=Array.from({length:capacity},()=>new Vector4())
    this.connected=new Uint8Array(capacity)
  }
  validate(input:BoatInput){
    if(input&& !('x' in input)&&input.length>this.capacity)throw RangeError('Too many hulls for hullCapacity')
    for(let i=0;i<this.capacity;i++){
      const b=boatAt(input,i)
      if(b && !(Number.isFinite(b.x)&&Number.isFinite(b.z)&&Number.isFinite(b.vx)&&Number.isFinite(b.vz)))
        throw RangeError('Invalid boat at slot '+i)
      const load=b?.bowLoad
      if(load!==undefined&&(!Array.isArray(load)||load.length!==2||!validLoad(load[0])||!validLoad(load[1])))
        throw RangeError('Expected two bow loads in [0,1] at slot '+i)
    }
  }
  sample(input:BoatInput,back:number){
    for(let i=0;i<this.capacity;i++){
      const b=boatAt(input,i),last=this.previous[i],v=this.uniforms[i].value
      if(!b){v.set(0,0,0,0);continue}
      const load=this.loads[i].value
      if(b.bowLoad)load.fromArray(b.bowLoad)
      else load.set(1,1)
      v.set(b.x,b.z,b.vx,b.vz)
      if(back>0&&this.connected[i]&&Math.hypot(b.x-last.x,b.z-last.y)<4){
        v.lerp(last,back)
        load.lerp(this.priorLoad[i],back)
      }
    }
  }
  finish(input:BoatInput){
    for(let i=0;i<this.capacity;i++){
      const b=boatAt(input,i)
      if(b){
        this.previous[i].set(b.x,b.z,b.vx,b.vz)
        if(b.bowLoad)this.priorLoad[i].fromArray(b.bowLoad)
        else this.priorLoad[i].set(1,1)
      }
      this.connected[i]=b?1:0
    }
  }
}
