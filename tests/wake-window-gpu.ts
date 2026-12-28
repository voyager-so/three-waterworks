import { StorageBufferAttribute, WebGPURenderer } from 'three/webgpu'
import { Fn, instanceIndex, storage } from 'three/tsl'
import { createInteractionField, type InteractionField } from '../src/interaction'
import { localDisturbance } from '../src/spectral/local'

/** Check both four-channel fields in world coordinates and exercise the
 * actual shader used to sample the ocean through a recentering threshold. */
export async function checkWakeWindow(renderer:WebGPURenderer){
  const n=129, dx=.5
  const pool=createInteractionField({moving:true,foamHistory:true,hullCapacity:2,size:n,style:'storm',swellScale:0})
  const fixed=createInteractionField({foamHistory:true,hullCapacity:2,size:n,style:'storm',swellScale:0})
  const queries=new StorageBufferAttribute(new Float32Array([2.125,-3.25,27.125,1.875,32,1]),2)
  const answers=new StorageBufferAttribute(queries.count,4)
  const point=storage(queries,'vec2').toReadOnly()
  const out=storage(answers,'vec4')
  const sample=Fn(()=>{
    out.element(instanceIndex).assign(localDisturbance(pool,point.element(instanceIndex)))
  })().compute(queries.count)
  const read=async(buffer:StorageBufferAttribute)=>new Float32Array(await renderer.getArrayBufferAsync(buffer))
  const snapshot=(p:InteractionField)=>Promise.all([read(p.field),read(p.foamHistory!)])
  const lookup=async()=>{renderer.compute(sample);return read(answers)}
  const origin=pool.origin.value
  let copied=0,empty=0
  async function scroll(x:number,z:number){
    const [a,b]=await snapshot(pool)
    const ox=origin.x,oz=origin.y
    if(!pool.follow(renderer,x,z))throw Error('Expected displacement')
    const [c,d]=await snapshot(pool)
    const di=(origin.x-ox)/dx,dj=(origin.y-oz)/dx
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const u=i+di,v=j+dj,k=4*(j*n+i),q=4*(v*n+u)
      const valid=u>=0&&v>=0&&u<n&&v<n
      for(let lane=0;lane<4;lane++){
        if(c[k+lane]!== (valid?a[q+lane]:0)||d[k+lane]!== (valid?b[q+lane]:0))
          throw Error('Wake scroll mismatch '+[x,z,i,j,lane])
      }
      if(valid)copied++
      else empty++
    }
  }
  const hulls=(t:number)=>[{x:6+t,z:1,vx:8,vz:0},{x:-7,z:1-t,vx:0,vz:-8}]
  try{
    for(const f of [pool,fixed]){
      f.splash(2,-3)
      f.splash(27,2)
      for(let k=0;k<4;k++)f.step(renderer,1/60,{boat:hulls(k*.125)})
      f.splash(-3,1)
    }
    if(pool.follow(renderer,2.9999,0))throw Error('Premature recenter')
    const before=await lookup()
    await scroll(3,0)
    const after=await lookup()
    let seam=0
    for(let i=0;i<after.length;i++)seam=Math.max(seam,Math.abs(before[i]-after[i]))
    if(!(after[3]>.2&&after[7]>.2&&after[11]===0&&seam<.0001))throw Error('Wake seam '+JSON.stringify({seam,before,after}))
    // A pending splash and both interpolated tracks cross a shift. Drift
    // and decay also use world-space phase, so compare active interiors.
    for(const f of [pool,fixed])f.step(renderer,1/30,{boat:hulls(.625)})
    const local=await snapshot(pool),world=await snapshot(fixed)
    let error=0,foam=0
    for(let j=32;j<96;j++)for(let i=32;i<96;i++){
      const k=4*(j*n+i),q=k-4*origin.x/dx
      for(let c=0;c<4;c++)for(let a=0;a<2;a++){
        error=Math.max(error,Math.abs(local[a][q+c]-world[a][k+c]))
      }
      foam+=local[1][q]+local[1][q+3]
    }
    if(!(error<1e-5&&foam>1))throw Error('World-space forcing '+JSON.stringify({error,foam}))
    await scroll(-6,8)
    await scroll(8,-6)
    pool.splash(-3,1)
    await scroll(1000,-2000)
    pool.splash(1000.5,-2001)
    pool.step(renderer,1/60)
    const [surface,air]=await snapshot(pool)
    const k=4*(62*n+65)
    if(!(surface[k]>.6&&air[k]>.9))throw Error('World impact missing after teleport')
    await scroll(996,-1996)
    return {copied,empty,seam,error,foam,hit:surface[k],fresh:air[k]}
  }finally{
    sample.dispose();queries.dispose();answers.dispose();pool.dispose();fixed.dispose()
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
    const result=await checkWakeWindow(renderer)
    const plain=createInteractionField({moving:true,size:65,style:'storm',swellScale:0})
    try{
      plain.splash(0,0)
      plain.step(renderer,1/60)
      plain.follow(renderer,-4,0)
      const data=new Float32Array(await renderer.getArrayBufferAsync(plain.field))
      if(!(data[4*(32*65+36)]>.6))throw Error('Missing wake without history')
    }finally{plain.dispose()}
    await device.queue.onSubmittedWorkDone()
    if(errors.length)throw Error(errors.join('\n'))
    if(renderer.info.memory.storageAttributes!==0)throw Error('Wake storage retained')
    return result
  }finally{await renderer.dispose()}
}
