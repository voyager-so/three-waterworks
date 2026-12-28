import { ACESFilmicToneMapping, PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu'
import { createTank } from '../demo/tank'
import { createOcean } from '../src'

/** Keep a single canvas, camera, scene and GPU device alive while retiring
 * each study. Snapshot before disposing the renderer, whose dispose resets
 * Three's counters. No storage readbacks, resize or forced garbage collection. */
export async function checkTurnover({cycles=3,tankOnly=false,cold=false}={}){
  if(!Number.isSafeInteger(cycles)||cycles<3||cycles>20)throw Error('Expected 3–20 cycles')
  const renderer=new WebGPURenderer({antialias:true,powerPreference:'high-performance'})
  renderer.toneMapping=ACESFilmicToneMapping
  renderer.setSize(320,180)
  await renderer.init()
  const scene=new Scene(),camera=new PerspectiveCamera(46,16/9,.1,1100)
  camera.position.set(5,3.8,6)
  camera.lookAt(0,1,0)
  const issues:string[]=[]
  const stats=()=>({...renderer.info.memory})
  type Stats=ReturnType<typeof stats>
  type Sample={name:string,live:Stats,retired:Stats,settled:Stats,survivors:Record<string,number>}
  const samples:Sample[]=[]
  try{
    if(!('isWebGPUBackend' in renderer.backend))throw Error('Expected WebGPU')
    const device=(renderer.backend as unknown as {device:GPUDevice}).device
    renderer.onDeviceLost=()=>issues.push('WebGPU device lost during turnover')
    device.addEventListener('uncapturederror',e=>issues.push(e.error.message))
    async function empty(){
      if(scene.children.length!==0||renderer.getRenderTarget()!==null)throw Error('Detached study left a mesh or target bound')
      renderer.render(scene,camera)
      await device.queue.onSubmittedWorkDone()
      return stats()
    }
    const baseline=await empty()
    const warmed=new WeakSet(renderer.info.resources)
    const after=new Map<string,Stats>()
    for(let i=0;i<cycles;i++){
      for(const kind of (tankOnly?['tank']:['tank','coast'])){
        const name=kind+'-'+(i+1)
        const before=new WeakSet(renderer.info.resources)
        let live:Stats
        if(kind==='tank'){
          const tank=createTank(scene,.33)
          try{
            if(cold){
              tank.update(renderer,0,true,1,1)
              tank.render!(renderer,camera)
            }
            tank.step(renderer,1/120,false,1,camera)
            tank.update(renderer,0,true,1,1)
            tank.render!(renderer,camera)
            live=stats()
          }finally{tank.dispose()}
        }else{
          const sea=createOcean(scene,{size:33,sprayCapacity:64,reflections:false,transmission:false})
          try{
            sea.splash(0,0)
            sea.step(renderer,1/60)
            renderer.render(scene,camera)
            live=stats()
          }finally{sea.dispose()}
        }
        const retired=stats()
        const settled=await empty()
        const survivors:Record<string,number>={}
        for(const item of renderer.info.resources){
          if(warmed.has(item)||before.has(item))continue
          const owner=item.creator?.at(-1)
          const where=owner&&'scene' in owner?(owner.scene.name||owner.scene.type):owner?'compute':'unknown'
          const id=[item.type,item.name||'-',item.size,where].join('/')
          survivors[id]=(survivors[id]??0)+1
        }
        samples.push({name,live,retired,settled,survivors})
        if(live.storageAttributes<baseline.storageAttributes+(kind==='tank'?8:3))issues.push(name+' did not allocate the live solver buffers')
        if(kind==='tank'&&live.renderTargets<baseline.renderTargets+5)issues.push(name+' missing particle render targets')
        for(const k of ['storageAttributes','indirectStorageAttributes','renderTargets','textures','readbackBuffers'] as const){
          if(settled[k]!==baseline[k])issues.push(name+' left '+k+' at '+settled[k]+' (baseline '+baseline[k]+')')
        }
        // Allow a one-time shared quad or warmed pipeline. Every subsequent
        // teardown of the same study must return to that plateau or lower.
        const prior=after.get(kind)
        if(prior){
          for(const k of Object.keys(settled) as (keyof Stats)[]){
            if(settled[k]>prior[k])issues.push(name+' grew '+k+' from '+prior[k]+' to '+settled[k])
          }
        }else after.set(kind,settled)
      }
    }
    await new Promise(resolve=>setTimeout(resolve,0))
    const {vendor,architecture,description}=device.adapterInfo
    return {adapter:[vendor,architecture,description].join(' '),baseline,samples,issues}
  }finally{await renderer.dispose()}
}
