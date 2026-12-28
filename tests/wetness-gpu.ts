import { StorageBufferAttribute, WebGPURenderer } from 'three/webgpu'
import { Fn, instanceIndex, storage, uniform } from 'three/tsl'
import { createWetness } from '../src/wetness'

/** Exercise a partial workgroup and real GPU depth changes without touching
 * the CPU-side array after the initial upload. */
export async function checkWetness(renderer:WebGPURenderer){
  const count=129
  const state=new StorageBufferAttribute(count,4)
  for(let i=0;i<count;i++)state.setXYZW(i,[0,.018,.034,.05,1][i%5],.5,-.7,3)
  const coarse=createWetness(state),fine=createWetness(state)
  const quick=createWetness(state,{drySeconds:2})
  const depth=uniform(0)
  const cells=storage(state,'vec4')
  const setDepth=Fn(()=>{
    cells.element(instanceIndex).x.assign(depth)
  })().compute(count)
  const read=async(buffer:StorageBufferAttribute)=>new Float32Array(await renderer.getArrayBufferAsync(buffer))
  let worst=0
  function compare(value:number,expected:number){
    worst=Math.max(worst,Math.abs(value-expected))
    if(!(worst<2e-5))throw Error('Wetness mismatch '+JSON.stringify({value,expected}))
  }
  try{
    for(const f of [coarse,fine,quick])f.step(renderer,0)
    const start=await read(coarse.wetness)
    const original=await read(state)
    if(original.some((v,i)=>v!==state.array[i]))throw Error('Wetness changed the river')
    const ramp=[0,0,.5,1,1]
    for(let i=0;i<count;i++)compare(start[i],ramp[i%5])
    renderer.compute(setDepth)
    coarse.step(renderer,4)
    for(let i=0;i<120;i++)fine.step(renderer,1/30)
    quick.step(renderer,2)
    const a=await read(coarse.wetness),b=await read(fine.wetness),c=await read(quick.wetness)
    for(let i=0;i<count;i++){
      compare(a[i],Math.max(0,Math.sqrt(ramp[i%5])-.5)**2)
      compare(b[i],a[i])
      compare(c[i],0)
    }
    coarse.step(renderer,4)
    const dry=await read(coarse.wetness)
    for(const v of dry)compare(v,0)
    depth.value=.12
    renderer.compute(setDepth)
    coarse.step(renderer,0)
    const rewetted=await read(coarse.wetness)
    for(const v of rewetted)compare(v,1)
    return {count,worst,initial:start[3],fourSeconds:a[3],eightSeconds:dry[3],rewetted:rewetted[3]}
  }finally{
    setDepth.dispose();coarse.dispose();fine.dispose();quick.dispose();state.dispose()
  }
}

export async function probe(){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  try{
    if(!('isWebGPUBackend' in renderer.backend))throw Error('WebGPU required')
    const device=(renderer.backend as unknown as {device:GPUDevice}).device
    const errors:string[]=[]
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
    const result=await checkWetness(renderer)
    await device.queue.onSubmittedWorkDone()
    if(errors.length)throw Error(errors.join('\n'))
    if(renderer.info.memory.storageAttributes!==0)throw Error('Wetness buffers retained')
    return result
  }finally{await renderer.dispose()}
}
