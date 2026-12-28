import type { WaterLook, WaterQuality } from './presets.js'
import { detectWaterCapabilities } from './webgl/capabilities.js'

export interface StartOceanOptions {
  look?:WaterLook
  quality?:WaterQuality
  antialias?:boolean
}

function delta(dt:number){
  if(!Number.isFinite(dt)||dt<0)throw RangeError(`dt=${dt} must be finite and >= 0 seconds`)
  return Math.min(.05,dt)
}

/** Start a preset ocean in a new scene. Append renderer.domElement, then
 * call update(deltaSeconds) before rendering. Sample returns base swell.
 * Dispose stops the loop and releases the ocean and its renderer. */
export async function startOcean({look='tropical',quality='high',antialias=true}:StartOceanOptions={}){
  const support=await detectWaterCapabilities()
  if(support.backend==='static')throw Error(support.reason)
  if(support.backend==='webgpu'){
    const [three,water]=await Promise.all([import('three/webgpu'),import('./index.js')])
    const options=water.oceanPreset(look,quality)
    const renderer=new three.WebGPURenderer({antialias})
    const ready=await water.initWaterRenderer(renderer).catch(async()=>{
      if(renderer.hasInitialized())await renderer.dispose()
      return null
    })
    if(ready){
      renderer.toneMapping=three.ACESFilmicToneMapping
      const scene=new three.Scene()
      const ocean=water.createOcean(scene,options)
      let disposed=false
      return {
        backend:'webgpu' as const,renderer,scene,sample:ocean.sample,
        update(dt:number){ocean.step(renderer,delta(dt))},
        async dispose(){
          if(disposed)return
          disposed=true
          await renderer.setAnimationLoop(null)
          ocean.dispose()
          await renderer.dispose()
        },
      }
    }
  }
  const [three,water]=await Promise.all([import('three'),import('./webgl/index.js')])
  const options=water.oceanPreset(look,quality)
  const renderer=new three.WebGLRenderer({antialias})
  renderer.toneMapping=three.ACESFilmicToneMapping
  const scene=new three.Scene()
  const ocean=water.createOcean(scene,options)
  let disposed=false
  return {
    backend:'webgl2' as const,renderer,scene,sample:ocean.sample,
    update(dt:number){ocean.update(ocean.time+delta(dt))},
    async dispose(){
      if(disposed)return
      disposed=true
      renderer.setAnimationLoop(null)
      ocean.dispose()
      renderer.dispose()
    },
  }
}

export type StartedOcean=Awaited<ReturnType<typeof startOcean>>
