import { StorageBufferAttribute, type WebGPURenderer } from 'three/webgpu'
import { Fn, instanceIndex, storage, uniform, wgslFn } from 'three/tsl'

const damp=wgslFn(`fn riverWetness(old:f32,depth:f32,age:f32)->f32{
  let coverage=smoothstep(.018,.05,depth);
  if(age==0.){return max(old,coverage);}
  let remaining=max(0.,sqrt(old)-age);
  return max(remaining*remaining,coverage);
}`)

/** Fixed-bed wetness. Borrows vec4(depth, hu, hv, bed) and owns one
 * float per cell, in the same order. Call after river updates, passing
 * elapsed simulation seconds. A zero step seeds coverage without drying.
 *
 * drySeconds is the time for a fully wet, exposed cell to dry completely.
 * Remaining drying time is proportional to sqrt(wetness), so advancing a
 * constant depth in smaller intervals gives the same fade up to rounding. */
export function createWetness(state:StorageBufferAttribute,{drySeconds=8}:{drySeconds?:number}={}){
  if(state.itemSize!==4||!(state.array instanceof Float32Array)||!Number.isSafeInteger(state.count)||state.count<1)
    throw RangeError('Expected a nonempty river state of float32 vec4 cells')
  if(!Number.isFinite(drySeconds)||drySeconds<=0)throw RangeError('Invalid river drying time')
  const wetness=new StorageBufferAttribute(state.count,1)
  const water=storage(state,'vec4').toReadOnly(), film=storage(wetness,'float')
  const age=uniform(0)
  const pass=Fn(()=>{
    const cell=film.element(instanceIndex)
    cell.assign(damp(cell,water.element(instanceIndex).x,age))
  })().compute(state.count).setName('River bed wetness')
  let disposed=false,time=0,owner:WebGPURenderer|undefined
  return {
    wetness,
    get time(){return time},
    step(renderer:WebGPURenderer,dt:number){
      if(disposed)throw Error('River wetness disposed')
      if(!Number.isFinite(dt)||dt<0)throw RangeError('Invalid wetness interval')
      if(!renderer.hasInitialized())throw Error('Initialize the renderer before stepping wetness')
      if(owner&&owner!==renderer)throw Error('Wetness belongs to another renderer')
      age.value=Math.min(1,dt/drySeconds)
      renderer.compute(pass)
      time+=dt
      owner=renderer
    },
    dispose(){
      if(disposed)return
      disposed=true
      pass.dispose()
      wetness.dispose()
    },
  }
}
