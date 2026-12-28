import { Color, Mesh, OrthographicCamera, RenderTarget, Scene, type WebGPURenderer } from 'three/webgpu'
import { createRiverField, createRiverSurface, createRiverSpray, createRiverState } from '../src'

/** One non-power-of-two field. +Z is closed, −Z extends 50 cm. A top-down
 * view maps each 37.5 cm cell interval to exactly three target pixels. */
export async function checkRiverLayoutGPU(renderer:WebGPURenderer){
  const grid={width:13,height:9,dx:.375,upstreamExtension:.5,downstreamExtension:0}
  const scene=new Scene()
  const field=createRiverField(createRiverState(new Float32Array(13*9),.8,{velocityZ:2}),grid)
  for(let i=0;i<13*9;i++)field.foam.array[4*i+3]=1
  const water=createRiverSurface(scene,field,{...grid,reflections:false,transmission:false})
  const jets=createRiverSpray(scene,field,grid)
  const target=new RenderTarget(64,64)
  const camera=new OrthographicCamera(-4,4,4,-4,.1,25)
  camera.position.set(0,8,0)
  camera.up.set(0,0,-1)
  camera.lookAt(0,0,0)
  const prior=renderer.getRenderTarget()
  const clear=renderer.getClearColor(new Color()),alpha=renderer.getClearAlpha()
  try{
    jets.update(renderer,.3)
    jets.prepare(renderer,camera)
    renderer.setRenderTarget(target)
    renderer.setClearColor(0,0)
    renderer.render(scene,camera)
    const draw=(scene.children[1] as Mesh).geometry.indirect!
    const instances=new Uint32Array(await renderer.getArrayBufferAsync(draw))[1]
    // Only the upstream row lies in the fully suppressed inlet strip.
    if(instances!==3*13*8)throw Error('Unexpected rectangular spray count '+instances)
    jets.update(renderer,.3,{enabled:false})
    renderer.render(scene,camera)
    const data=await renderer.readRenderTargetPixelsAsync(target,0,0,64,64)
    let area=0
    for(let i=3;i<data.length;i+=4)if(data[i]>0)area++
    if(area!==36*28)throw Error('Unexpected rectangular river coverage '+area)
    return {area,instances}
  }finally{
    renderer.setRenderTarget(prior)
    renderer.setClearColor(clear,alpha)
    target.dispose()
    jets.dispose()
    water.dispose()
    field.dispose()
  }
}

export async function checkLayoutAlone(){
  const {WebGPURenderer}=await import('three/webgpu')
  const {checkRiverEdgeGPU}=await import('./river-edge-gpu')
  const renderer=new WebGPURenderer()
  renderer.setSize(64,64)
  await renderer.init()
  try{
    if(!('isWebGPUBackend' in renderer.backend))throw Error('WebGPU required')
    const edge=await checkRiverEdgeGPU(renderer)
    const {checkSluiceGPU}=await import('./sluice-gpu')
    const sluice=await checkSluiceGPU(renderer)
    const {checkDebrisGPU}=await import("./debris-gpu")
    const debris=await checkDebrisGPU(renderer)
    const {checkDebrisWake}=await import('./debris-wake-gpu')
    const wakes=await checkDebrisWake(renderer)
    const river=await checkRiverLayoutGPU(renderer)
    if(renderer.info.memory.storageAttributes||renderer.info.memory.indirectStorageAttributes)throw Error('Retained river buffers')
    return {edge,river,sluice,debris,wakes}
  }finally{await renderer.dispose()}
}
