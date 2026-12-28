import {PerspectiveCamera,RenderTarget,Scene,StorageBufferAttribute,WebGPURenderer} from 'three/webgpu'
import {createWheelSpray} from '../src/wheel-spray'

export async function probe(){
  const renderer=new WebGPURenderer()
  await renderer.init()
  const scene=new Scene(),camera=new PerspectiveCamera(55,1.6,.1,80)
  camera.position.set(0,6,.001)
  camera.lookAt(0,0,0)
  const target=new RenderTarget(320,200)
  const width=128,height=96,dx=.125
  const state=new StorageBufferAttribute(width*height,4)
  // Right half wet, left dry. At x=0 only the front axle can launch.
  for(let i=0;i<state.count;i++)state.setXYZW(i,i%width<width/2?0:.42,0,0,-.42)
  const spray=createWheelSpray(scene,state,{width,height,dx})
  const device=(renderer.backend as unknown as {device:GPUDevice}).device
  const errors:string[]=[]
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
  function drive(i:number,x:number,speed:number){
    spray.update(renderer,i/60,{vehicle:{x,z:0,heading:Math.PI/2,speed}})
    spray.prepare(renderer,camera)
  }
  async function paint(){
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    renderer.setRenderTarget(null)
    const data=await renderer.readRenderTargetPixelsAsync(target,0,0,320,200)
    let left=0,right=0
    for(let i=0;i<data.length;i+=4){
      if(i%1280<640)left+=data[i]
      else right+=data[i]
    }
    return {left,right}
  }
  try{
    for(let i=0;i<12;i++)drive(i,-5+i/8,7.5)
    const dry=await paint()
    for(let i=12;i<24;i++)drive(i,(i-23)/8,7.5)
    const front=await paint()
    drive(24,0,0)
    const coast=await paint()
    drive(0,0,0)
    const rewind=await paint()
    for(let i=1;i<14;i++)drive(i,(13-i)/8,-7.5)
    const reverse=await paint()
    for(let i=14;i<=112;i++)drive(i,0,0)
    const stopped=await paint()
    if(errors.length)throw Error(errors.join('\n'))
    const report={dry,front,coast,rewind,reverse,stopped}
    if(dry.left+dry.right+rewind.left+rewind.right+stopped.left+stopped.right||
      front.left>front.right*.04||front.right<2000||coast.right<2000||reverse.right<1000)
      throw Error('Unexpected wheel spray '+JSON.stringify(report))
    return report
  }finally{
    spray.dispose()
    state.dispose()
    target.dispose()
    await renderer.dispose()
  }
}
