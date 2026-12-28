import {WebGPURenderer} from 'three/webgpu'
import {createInteractionField} from '../src/interaction'
import {createPlankton} from '../src/plankton'

export async function checkPlankton(renderer:WebGPURenderer){
  const test=(ok:boolean,reason:string)=>{if(!ok)throw Error('Plankton '+reason)}
  const n=129,centre=4*(n*n-1)/2
  async function read(p:ReturnType<typeof createPlankton>){
    const data=new Float32Array(await renderer.getArrayBufferAsync(p.light))
    test(data.length===4*n*n&&data.every(v=>v>=0&&v<=1),'range')
    return data
  }
  async function drive(foamHistory:boolean){
    const f=createInteractionField({foamHistory,size:n,style:'storm',swellScale:2})
    const p=createPlankton(f)
    try{
      const dt=1/60
      for(let k=0;k<3;k++){f.step(renderer,dt);p.step(renderer,dt)}
      test((await read(p)).every(v=>v===0),'quiet sea')
      f.splash(0,0,1)
      f.step(renderer,dt)
      p.step(renderer,dt)
      const bright=await read(p)
      test(bright[centre]>.39&&bright[centre+1]>bright[centre+2]&&bright[centre+3]>.99,'first flash')
      test(bright[centre+4*12]===0,'localized splash')
      for(let k=0;k<16;k++){
        f.step(renderer,dt,{boat:{x:9+k*dt*3,z:1,vx:3,vz:0}})
        p.step(renderer,dt)
      }
      const wake=await read(p)
      let peak=0
      for(let i=10;i<26;i++)for(let j=-3;j<8;j++)
        peak=Math.max(peak,wake[centre+4*(i+n*j)])
      test(peak>.09,'hull response '+peak)
      return {foamHistory,flash:bright[centre],peak}
    }finally{p.dispose();f.dispose()}
  }

  // Prescribed forcing then silence gives an exact exponential reference.
  async function pulse(dt:number){
    const f=createInteractionField({size:n})
    const p=createPlankton(f)
    try{
      f.field.setXYZW(centre/4,.3,0,0,.9)
      f.field.needsUpdate=true
      for(let i=0;i<Math.round(.1/dt);i++)p.step(renderer,dt)
      const on=await read(p)
      f.field.array.fill(0)
      f.field.needsUpdate=true
      for(let i=0;i<Math.round(.5/dt);i++)p.step(renderer,dt)
      const tail=await read(p)
      const flash=(1-Math.exp(-41.82*.1))*Math.exp(-4.82*.5)
      const glow=(1-Math.exp(-11.28*.1))*Math.exp(-.78*.5)
      const error=Math.max(Math.abs(tail[centre+1]-flash),Math.abs(tail[centre+2]-glow))
      test(error<1e-4&&tail[centre+3]===0&&tail[centre]<on[centre],'decay error '+error)
      // Uniform sub-threshold current must advect the trail eastward.
      for(let i=0;i<n*n;i++)f.field.setY(i,.05)
      f.field.needsUpdate=true
      p.step(renderer,.05)
      const drift=await read(p)
      test(drift[centre+4]>drift[centre-4]+.0001,'drift')
      f.setRocks([{x:0,z:0,radius:1}])
      p.step(renderer,.05)
      const mask=await read(p)
      test(mask.slice(centre,centre+4).every(v=>v===0),'land mask')
      return {dt,error,afterglow:tail[centre+2],east:drift[centre+4]}
    }finally{p.dispose();f.dispose()}
  }
  return [await drive(false),await drive(true),await pulse(.05),await pulse(1/60)]
}

export async function probe(){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  try{
    const device=(renderer.backend as unknown as {device:GPUDevice}).device
    const errors:string[]=[]
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
    const result=await checkPlankton(renderer)
    await device.queue.onSubmittedWorkDone()
    if(errors.length)throw Error(errors.join('\n'))
    if(renderer.info.memory.storageAttributes!==0)throw Error('Plankton buffers retained')
    return result
  }finally{await renderer.dispose()}
}
