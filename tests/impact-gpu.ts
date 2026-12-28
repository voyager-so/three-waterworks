import { PerspectiveCamera, RenderTarget, Scene, StorageBufferAttribute, WebGPURenderer } from 'three/webgpu'
import {createImpactPlumes} from '../src/impact-plumes'

export async function probe(){
  const renderer=new WebGPURenderer()
  await renderer.init()
  const scene=new Scene(),camera=new PerspectiveCamera(55,1.6,.1,80)
  camera.position.set(1,4.1,-14)
  camera.lookAt(0,5,0)
  const target=new RenderTarget(320,200)
  const width=48,height=48,dx=.2
  const state=new StorageBufferAttribute(width*height,4),foam=new StorageBufferAttribute(width*height,4)
  function wave(speed:number){
    for(let i=0;i<width*height;i++){
      const solid=i>=width*height/2
      state.setXYZW(i,solid?0:1,0,solid?0:speed,solid?2.6:-1)
    }
    state.needsUpdate=true
  }
  wave(0)
  const spray=createImpactPlumes(scene,{state,foam},{width,height,dx})
  const device=(renderer.backend as unknown as {device:GPUDevice}).device
  const errors:string[]=[]
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
  async function paint(t:number){
    spray.update(renderer,t)
    spray.prepare(renderer,camera)
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    renderer.setRenderTarget(null)
    const data=await renderer.readRenderTargetPixelsAsync(target,0,0,320,200)
    let sum=0,weighted=0
    for(let i=0;i<data.length;i+=4){
      sum+=data[i]
      weighted+=data[i]*Math.floor(i/1280)
    }
    return {sum,row:weighted/Math.max(1,sum)}
  }
  try{
    const calm=await paint(0)
    wave(-4)
    const leaving=await paint(.06)
    wave(4.8)
    await paint(.12)
    wave(0)
    const low=await paint(.34),high=await paint(.97)
    const gone=await paint(3.78)
    const rewind=await paint(.06)
    if(errors.length)throw Error(errors.join('\n'))
    const report={calm,leaving,low,high,gone,rewind}
    if(calm.sum||leaving.sum||gone.sum||rewind.sum||low.sum<200||high.sum<3000||high.row>low.row-10)
      throw Error('Unexpected impact arc '+JSON.stringify(report))
    return report
  }finally{
    spray.dispose()
    state.dispose()
    foam.dispose()
    target.dispose()
    await renderer.dispose()
  }
}
