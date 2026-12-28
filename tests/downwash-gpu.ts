import { WebGPURenderer } from 'three/webgpu'
import { createInteractionField } from '../src/interaction'
import { sampleDownwash } from '../src/ocean/downwash'

/** World-space rotor footprint, signed volume and splash history through
 * a shift and shutdown. Reads only in the probe, never in the game loop. */
export async function checkDownwash(renderer:WebGPURenderer){
  const n=129,dx=.5,dt=1/60
  const field=createInteractionField({moving:true,foamHistory:true,downwash:true,size:n,style:'storm',swellScale:0})
  const hub={x:2048,z:-1024,height:7,vx:0,vz:0}
  const read=async()=>new Float32Array(await renderer.getArrayBufferAsync(field.field))
  try{
    field.follow(renderer,hub.x,hub.z)
    field.setDownwash({...hub,intensity:0})
    field.step(renderer,dt)
    if((await read()).some(v=>v!==0))throw Error('Disabled wash moved the surface')
    field.setDownwash(hub)
    field.step(renderer,dt)
    const first=await read()
    let worst=0
    for(let j=1;j<n-1;j++)for(let i=1;i<n-1;i++){
      const k=4*(j*n+i)
      const expected=sampleDownwash(field.downwash!,hub.x+i*dx-32,hub.z+j*dx-32,dx)
      const factor=dt*Math.exp(-dt*.56)
      worst=Math.max(worst,Math.abs(first[k+1]-expected.ax*factor),Math.abs(first[k+2]-expected.az*factor))
    }
    if(!(worst<1e-6))throw Error('Rotor velocity mismatch '+worst)
    for(let i=1;i<90;i++){
      if(i===30)field.follow(renderer,hub.x+4,hub.z)
      field.step(renderer,dt)
    }
    const water=await read(),air=new Float32Array(await renderer.getArrayBufferAsync(field.foamHistory!))
    const centre=4*(64*n+56)
    const trough=water[centre]
    let crest=0,volume=0,ring=0,fresh=0
    for(let i=0;i<water.length;i+=4){
      volume+=water[i]*dx*dx
      crest=Math.max(crest,water[i])
      ring=Math.max(ring,water[i+3])
      fresh=Math.max(fresh,air[i])
    }
    if(!(trough<-.01&&crest>.001&&Math.abs(volume)<1e-4&&ring>.4&&fresh>.05&&water[centre+3]<.05))
      throw Error('Rotor wave missing '+JSON.stringify({trough,crest,volume,ring,fresh}))
    field.setDownwash(null)
    for(let i=0;i<36;i++)field.step(renderer,dt)
    const rebound=(await read())[centre]
    if(!(rebound>trough+.001))throw Error('Expected rebound '+rebound)
    return {worst,trough,crest,volume,ring,fresh,rebound}
  }finally{field.dispose()}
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
    const result=await checkDownwash(renderer)
    await device.queue.onSubmittedWorkDone()
    if(errors.length)throw Error(errors.join('\n'))
    if(renderer.info.memory.storageAttributes!==0)throw Error('Downwash buffers retained')
    return result
  }finally{await renderer.dispose()}
}
