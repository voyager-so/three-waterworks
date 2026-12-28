import {StorageBufferAttribute,type Node,type WebGPURenderer} from 'three/webgpu'
import {Fn,If,Loop,instanceIndex,storage,uint,uniform,vec2,vec3,vec4} from 'three/tsl'
import {stepSeconds,type Triple} from './model.js'

/** One disjoint interval of reaction on the moving sphere, in world axes. */
export interface ParticleReaction {
  /** Simulation seconds at submission. */
  time:number
  /** Duration of this sample, in seconds. */
  duration:number
  /** Newton seconds. Apply exactly once to momentum. */
  impulse:Triple
  /** Interval mean in newtons, for monitoring or haptics. */
  force:Triple
}

/** Reuse the pressure binding. The first N pairs are Jacobi multipliers
 * read by neighbours. Only invocation i ever writes slots i+N and i+2N.
 * The last sweep with air already uses eight storage bindings. */
export function createReactionMeter(scratch:StorageBufferAttribute,n:number,mass:number){
  const history=storage(scratch,'vec2')
  function slots(i:Node<'uint'>){
    return [history.element(i.add(uint(n))),history.element(i.add(uint(2*n)))]
  }
  function record(dv:Node<'vec3'>){
    const change=dv.toVar()
    If(change.dot(change).greaterThan(0),()=>{
      const [xy,z]=slots(instanceIndex)
      xy.addAssign(change.xy)
      z.addAssign(vec2(change.z,0))
    })
  }
  // A two-stage float reduction avoids integer overflow and contended
  // atomics. Convert the fluid velocity correction to sphere impulse once.
  const lanes=Math.min(256,n),partial=new StorageBufferAttribute(lanes,4)
  const reaction=new StorageBufferAttribute(1,4),duration=uniform(0)
  const gather=Fn(()=>{
    const sum=vec3(0).toVar()
    Loop(Math.ceil(n/lanes),({i})=>{
      const k=instanceIndex.add(uint(i).mul(uint(lanes))).toVar()
      If(k.lessThan(uint(n)),()=>{
        const [xy,z]=slots(k)
        sum.addAssign(vec3(xy,z.x))
        xy.assign(vec2(0));z.assign(vec2(0))
      })
    })
    storage(partial,'vec4').element(instanceIndex).assign(vec4(sum,0))
  })().compute(lanes).setName('Collect sphere contacts')
  function sumImpulse(){
    const sum=vec3(0).toVar()
    const input=storage(partial,'vec4').toReadOnly()
    Loop(lanes,({i})=>{sum.addAssign(input.element(uint(i)).xyz)})
    return sum.mul(-mass)
  }
  const reduce=Fn(()=>{
    storage(reaction,'vec4').element(uint(0)).assign(vec4(sumImpulse(),duration))
  })().compute(1).setName('Sum sphere impulse')
  const passes=[gather,reduce]
  let last=0,pending=false,disposed=false
  function flush(renderer:WebGPURenderer,ticks:number){
    if(pending||last===ticks)return false
    duration.value=(ticks-last)*stepSeconds
    renderer.compute(passes)
    last=ticks
    return true
  }
  async function read(renderer:WebGPURenderer,ticks:number):Promise<ParticleReaction|null>{
    if(!flush(renderer,ticks))return null
    pending=true
    const seconds=duration.value
    try{
      const data=new Float32Array(await renderer.getArrayBufferAsync(reaction))
      if(data.length!==4||!data.every(Number.isFinite)||data[3]!==Math.fround(seconds))
        throw Error('Invalid particle reaction snapshot')
      const [x,y,z]=data
      return {time:ticks*stepSeconds,duration:seconds,impulse:[x,y,z],force:[x/seconds,y/seconds,z/seconds]}
    }finally{
      pending=false
      if(disposed)reaction.dispose()
    }
  }
  function dispose(){
    disposed=true
    gather.dispose();reduce.dispose();partial.dispose()
    if(!pending)reaction.dispose()
  }
  return {record,history,reaction,flush,read,dispose,gather,sumImpulse}
}
