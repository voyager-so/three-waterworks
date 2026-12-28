import {WebGPURenderer} from 'three/webgpu'
import {createBounce} from '../demo/bounce'

// Hold a fixed simulation duration, independent of the sampling cadence.
// The regular runs explicitly synchronize feedback to isolate the effect
// of packet size from the time needed to render the demo on a particular GPU.
export async function probe(){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  if(!('isWebGPUBackend' in renderer.backend))throw Error('WebGPU required')
  const device=(renderer.backend as unknown as {device:GPUDevice}).device
  const errors:string[]=[]
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
  const reports:Record<string,number|boolean>[]=[],baseline:number[]=[]
  async function run(hz:number,stall=false){
    const demo=createBounce(.4),{field,body}=demo
    let peak=0,low=4,speed=0,lag=0,submissions=0
    const path:number[]=[]
    const start=performance.now()
    try{
      const frames=hz*2
      for(let i=0;i<frames;i++){
        if(i===hz)demo.launch(.86,-1.8,.77)
        const mark=performance.now()
        body.step(renderer,1/hz)
        submissions+=performance.now()-mark
        // Deliberately miss a quarter second of readbacks across impact.
        if(!stall||i<hz*.35||i>=hz*.6)await demo.sync()
        const {x,y,z,radius}=demo.sphere()
        const inside=Math.min(y,4-y,3-Math.abs(x),2-Math.abs(z))
        if(!(inside>radius+.3999))throw Error('Sphere escaped the tank')
        const sample=body.lastReaction
        if(sample){
          peak=Math.max(peak,sample.force[1])
          lag=Math.max(lag,field.time-sample.time)
        }
        speed=Math.max(speed,Math.hypot(...body.velocity))
        low=Math.min(low,y)
        if((i+1)%(hz/15)===0)path.push(x,y,z)
      }
      const ms=performance.now()-start
      if(!(peak>100&&low<2.4&&speed<=5.00001&&body.accepted>0&&(!stall||body.expired>=1)))
        throw Error('Expected bounded nonzero response '+JSON.stringify({hz,peak,speed,low,expired:body.expired}))
      if(!baseline.length)baseline.push(...path)
      const deviation=Math.max(...path.map((p,i)=>Math.abs(p-baseline[i])))
      reports.push({hz,stall,peak,low,speed,lag,expired:body.expired,accepted:body.accepted,
        maxCoordinateDelta:deviation,submitMs:submissions/frames,totalMs:ms})
      return deviation
    }finally{body.dispose();field.dispose()}
  }
  try{
    await run(60)
    const repeat=await run(60)
    if(repeat>.04)throw Error('Synchronized repeat drift '+repeat)
    for(const hz of [15,30,120])await run(hz)
    await run(60,true)
    await device.queue.onSubmittedWorkDone()
    if(errors.length)throw Error(errors.join('\n'))
    if(renderer.info.memory.storageAttributes!==0)throw Error('Bounce buffers retained')
    return reports
  }finally{renderer.dispose()}
}
