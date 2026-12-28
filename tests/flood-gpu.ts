import { Mesh, PerspectiveCamera, RenderTarget, Scene, StorageBufferAttribute, WebGPURenderer } from 'three/webgpu'
import { createFloodSpray } from '../src/flood-spray.js'

export async function probe(){
  const renderer=new WebGPURenderer()
  const width=24,height=24
  const scene=new Scene(),camera=new PerspectiveCamera(49,2,.05,100)
  camera.position.set(0,1,4.4)
  camera.lookAt(0,1,.5)
  const target=new RenderTarget(320,160)
  await renderer.init()
  const state=new StorageBufferAttribute(width*height,4)
  const foam=new StorageBufferAttribute(width*height,4)
  const spray=createFloodSpray(scene,{state,foam},{width,height,dx:1/6})
  const draw=(scene.children[0] as Mesh).geometry.indirect!
  const device=(renderer.backend as unknown as {device:GPUDevice}).device
  const errors:string[]=[]
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
  function fill(front:'dry'|'uniform'|'wall'|'edge'){
    for(let i=0;i<width*height;i++){
      const wet=front!=='dry'&&(front==='uniform'||i<width*height/2)
      const h=wet?.14:0
      state.setXYZW(i,h,0,h*4.5,front==='wall'&&!wet?4:0)
    }
    state.needsUpdate=true
  }
  async function check(t:number,expected:number){
    spray.update(renderer,t)
    spray.prepare(renderer,camera)
    const n=new Uint32Array(await renderer.getArrayBufferAsync(draw))[1]
    if(n!==expected)throw Error('Tick '+t+': '+n+' instances vs '+expected)
    return n
  }
  async function paint(){
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    renderer.setRenderTarget(null)
    const data=await renderer.readRenderTargetPixelsAsync(target,0,0,320,160)
    let sum=0,weighted=0
    for(let i=0;i<data.length;i+=4){
      sum+=data[i]
      weighted+=data[i]*Math.floor(i/1280)
    }
    if(!(sum>1000))throw Error('No spray pixels')
    return {sum,row:weighted/sum}
  }
  try{
    fill('uniform')
    await check(0,0)
    fill('edge')
    const front=await check(.1,width*8)
    fill('dry')
    await check(.27,front)
    const low=await paint()
    await check(1.8,0)
    fill('wall')
    const jets=await check(2,width*8)
    fill('dry')
    await check(2.17,jets)
    const high=await paint()
    if(high.row>=low.row-3)throw Error('Expected higher trajectory at the wall')
    await check(.04,0)
    await device.queue.onSubmittedWorkDone()
    if(errors.length)throw Error(errors.join('\n'))
    return {front,jets,low,high}
  }finally{
    spray.dispose()
    state.dispose()
    foam.dispose()
    target.dispose()
    await renderer.dispose()
  }
}
