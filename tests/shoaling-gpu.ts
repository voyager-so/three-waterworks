import { FloatType,OrthographicCamera,RenderTarget,Scene,StorageBufferAttribute,WebGPURenderer } from 'three/webgpu'
import {Fn,instanceIndex,positionWorld,storage,vec4} from 'three/tsl'
import { bakeShoaling,createOcean } from '../src/index'
import { shoalNode } from '../src/shoal-node'

export async function probe(){
  const renderer=new WebGPURenderer()
  await renderer.init()
  const map=bakeShoaling((x,z)=>Math.min(5,Math.hypot(x-1,z+2)*.3-.72))
  const scene=new Scene(),ocean=createOcean(scene,{shoaling:map,size:96,foamHistory:true,rocks:[{x:1,z:-2,radius:2.4}]})
  const target=new RenderTarget(128,128,{type:FloatType})
  const camera=new OrthographicCamera(-16.125,15.875,16.125,-15.875,.1,20)
  camera.position.set(0,10,0)
  camera.up.set(0,0,-1)
  camera.lookAt(0,0,0)
  const count=512
  const input=new StorageBufferAttribute(count,4),output=new StorageBufferAttribute(count,4)
  for(let i=0;i<count;i++)input.setXYZW(i,(i%32)*1.933-30.31,Math.floor(i/32)*3.87-29.87,i*.037,0)
  const coords=storage(input,'vec4').toReadOnly(),result=storage(output,'vec4')
  const sample=shoalNode(map,'reef')
  const pass=Fn(()=>{
    const p=coords.element(instanceIndex)
    result.element(instanceIndex).assign(vec4(sample(p.xy,p.z),1))
  })().compute(count)
  try{
    renderer.compute(pass)
    const values=new Float32Array(await renderer.getArrayBufferAsync(output))
    let height=0,slope=0,vertex=0,foam=0
    for(let i=0;i<count;i++){
      const {normal:n,height:h}=map.sample(input.getX(i),input.getY(i),input.getZ(i),'reef')
      height=Math.max(height,Math.abs(h-values[i*4]))
      slope=Math.max(slope,Math.abs(n.x/n.y+values[i*4+1]),Math.abs(n.z/n.y+values[i*4+2]))
    }
    // Top down with one pixel centre per 25 cm vertex. Check the displaced
    // position node itself, using world XZ so texture row order is immaterial.
    ocean.sky.visible=false
    ocean.mesh.material.colorNode=positionWorld.add(32) // node materials clamp negative RGB
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    const image=await renderer.readRenderTargetPixelsAsync(target,0,0,128,128)
    if(!(image instanceof Float32Array))throw Error('Expected world position readback')
    for(let i=0;i<image.length;i+=4){
      const x=image[i]-32,z=image[i+2]-32
      if(Math.abs(x-(i/4%128*.25-16))>.001)throw Error('Missing sample '+i+': '+x)
      vertex=Math.max(vertex,Math.abs(image[i+1]-32-ocean.elevation(x,z)))
    }
    renderer.setRenderTarget(null)
    for(let i=0;i<24;i++)ocean.step(renderer,1/60)
    const wet=new Float32Array(await renderer.getArrayBufferAsync(ocean.simulation.field))
    for(let k=3;k<wet.length;k+=4)foam=Math.max(foam,wet[k])
    if(!(height<.0001&&vertex<.0002&&slope<.0002&&foam>.02))throw Error(JSON.stringify({height,vertex,slope,foam}))
    let velocity=0
    for(let k=1;k<wet.length;k+=4)velocity=Math.max(velocity,Math.hypot(wet[k],wet[k+1]))
    if(!(velocity>0))throw Error('No reflection from solid contact')
    const flat=createOcean(new Scene(),{size:65,swellScale:0,shoaling:map,rocks:[{x:1,z:-2,radius:2.4}]})
    try{
      flat.step(renderer,1/30)
      const state=new Float32Array(await renderer.getArrayBufferAsync(flat.simulation.field))
      if(state.some(v=>v!==0))throw Error('Residual waves at zero swell')
      flat.splash(0,7,1)
      flat.step(renderer,0)
      flat.step(renderer,1/60)
      const hit=new Float32Array(await renderer.getArrayBufferAsync(flat.simulation.field))
      if(!(hit[(39*65+32)*4]>.1))throw Error('Paused splash lost')
    }finally{flat.dispose()}
    return {height,vertex,slope,foam,velocity}
  }finally{
    renderer.setRenderTarget(null)
    pass.dispose();input.dispose();output.dispose();target.dispose();ocean.dispose();map.dispose();renderer.dispose()
  }
}
