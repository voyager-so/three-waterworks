import type { WebGPURenderer } from 'three/webgpu'
import { createBasinReference,createBasinField } from '../src/basin/field'

export async function checkBasinGPU(renderer:WebGPURenderer){
  const options={width:5,depth:3,columns:71,rows:53,waveSpeed:3.1,damping:.38}
  const cpu=createBasinReference(options)
  const gpu=createBasinField(options)
  let error=0,peak=0,foam=0
  try{
    for(let i=0;i<32;i++){
      for(const engine of [cpu,gpu]){
        if(i===1){
          engine.splash(.41,.23,1.6)
          engine.splash(-2.38,-1.49,.92,.19)
        }
        if(i===7)engine.setPressure(-.16,.61,.07,.33)
        if(i===13)engine.splash(2.5,1.5,.53)
        if(i===16)engine.setPressure(0,0,0)
        if(i===22)engine.splash(.3,-1.2,-.56)
      }
      const elapsed=[1/60,1/240,1/30,1/90][i%4]
      cpu.step(renderer,elapsed)
      gpu.step(renderer,elapsed)
    }
    const actual=new Float32Array(await renderer.getArrayBufferAsync(gpu.field))
    if(actual.length!==cpu.field.length||gpu.time!==cpu.time)throw Error('Basin size or elapsed time mismatch')
    for(let i=0;i<actual.length;i++){
      const delta=Math.abs(actual[i]-cpu.field[i])
      if(!(delta<.0001))throw Error('Basin mismatch at '+i+' CPU='+cpu.field[i]+' GPU='+actual[i])
      if(i%4===0)peak=Math.max(peak,Math.abs(actual[i]))
      if(i%4===3)foam=Math.max(foam,actual[i])
      error=Math.max(error,delta)
    }
    if(peak<.01||foam<.1)throw Error('Missing basin response')
    return {error,peak,foam,time:gpu.time}
  }finally{
    cpu.dispose()
    gpu.dispose()
  }
}
