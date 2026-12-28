import type {WebGPURenderer} from 'three/webgpu'
import {createSpectralProbe} from '../src/spectral/probe'
import {coastField} from '../src/coast/field'

/** Follow several fronts across a beach with an island. Compare sparse queries
 * with raw GPU state and look for retained wetness above the retreating edge. */
export async function checkCoastGPU(renderer:WebGPURenderer){
  const terrain=(x:number,z:number)=>Math.max(z*.18,1.2-.32*((x-6)**2+(z+6)**2))
  // The origin is a texel centre in every band. Disable horizontal
  // displacement so the CPU inverse probe and grid use the same point.
  const sea=coastField(()=>-4,{span:96,quality:'low',spectrum:{size:128,choppiness:0}})
  try{
    const probe=createSpectralProbe(sea.waves!.bands.map(b=>b.spectrum),{maxModes:Infinity})
    for(let i=0;i<3;i++){
      sea.step(renderer,.05)
      const [q]=await sea.sample(renderer,[{x:0,z:0}])
      const expected=probe.sample(0,0,sea.tick.value).height
      if(!q||Math.abs(q.height-expected)>.002)
        throw Error('Coast FFT mismatch '+JSON.stringify({q,expected}))
    }
  }finally{sea.dispose()}
  const still=coastField(terrain,{swellScale:0,quality:'low'})
  try{
    still.step(renderer,.05)
    const rows=await still.sample(renderer,[{x:0,z:-12},{x:6,z:-6},{x:0,z:4},{x:0,z:-40}])
    if(!rows[0]||Math.abs(rows[0].height)>.00001||rows.slice(1).some(Boolean))
      throw Error('Coast at rest or dry sample mismatch')
  }finally{still.dispose()}
  const field=coastField(terrain,{quality:'low'})
  const {size,dx}=field
  let wet=0,drained=0,foam=0,peak=-Infinity,trough=Infinity,flow=0,back=0
  try{
    for(let frame=0;frame<32;frame++){
      for(let i=0;i<10;i++)field.step(renderer,.05)
      const rows=await field.sample(renderer,[{x:0,z:-5},{x:0,z:1}])
      const water=new Float32Array(await renderer.getArrayBufferAsync(field.state))
      const air=new Float32Array(await renderer.getArrayBufferAsync(field.air))
      const film=new Float32Array(await renderer.getArrayBufferAsync(field.wetness))
      if(!water.every(Number.isFinite)||!air.every(Number.isFinite)||!film.every(Number.isFinite))
        throw Error('Nonfinite coast state')
      const j=((size-1)/2-5/dx)*size+(size-1)/2
      const q=rows[0]
      if(q){
        if(Math.abs(q.height-water[4*j]-water[4*j+3])>.001)throw Error('Coast sample mismatch')
        peak=Math.max(peak,q.height);trough=Math.min(trough,q.height)
        flow=Math.max(flow,q.velocity.z);back=Math.min(back,q.velocity.z)
      }
      for(let i=0;i<film.length;i++){
        const h=water[4*i]
        if(h<0||film[i]<0||film[i]>1||air[4*i]<0||air[4*i]>1)throw Error('Invalid coast range')
        foam=Math.max(foam,air[4*i])
        if(water[4*i+3]>.1&&film[i]>.4){
          if(h>.05)wet++
          if(h<.01)drained++
        }
      }
    }
    const report={wet,drained,foam,peak,trough,flow,back}
    if(!wet||!drained||foam<.5||peak-trough<.22||flow<.2||back>-.1)
      throw Error('Coast failed run-up and return test '+JSON.stringify(report))
    return report
  }finally{field.dispose()}
}
