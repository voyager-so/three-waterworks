import { REVISION, Scene, WebGPURenderer } from 'three/webgpu'

const supportedRevision='188'

function assertRevision(revision=REVISION){
  if(revision!==supportedRevision)
    throw Error(`Three Waterworks requires Three.js r${supportedRevision}; found r${revision}. Install three@0.188 and deduplicate it.`)
}

export function assertWaterScene(scene:Scene){
  assertRevision()
  if(!(scene instanceof Scene))
    throw Error('Three Waterworks needs a Scene from the same Three.js copy. Run npm ls three and deduplicate Three.js.')
}

function assertRenderer(renderer:unknown):asserts renderer is WebGPURenderer{
  assertRevision()
  if(renderer instanceof WebGPURenderer)return
  if(renderer && typeof renderer==='object' && 'isWebGPURenderer' in renderer && renderer.isWebGPURenderer)
    throw Error('Three Waterworks and the renderer use different Three.js copies. Run npm ls three and deduplicate Three.js r188.')
  throw Error('Three Waterworks requires WebGPURenderer from three/webgpu. In React Three Fiber, set the Canvas gl factory.')
}

function assertBackend(renderer:WebGPURenderer){
  if(!('isWebGPUBackend' in renderer.backend && renderer.backend.isWebGPUBackend))
    throw Error('Three Waterworks requires a WebGPU backend. Disable forceWebGL and open on HTTPS or localhost with WebGPU available.')
}

export function assertWaterRenderer(renderer:unknown):asserts renderer is WebGPURenderer{
  assertRenderer(renderer)
  assertBackend(renderer)
  if(!renderer.hasInitialized())
    throw Error('Three Waterworks received an uninitialized renderer. Await renderer.init() or initWaterRenderer(renderer) before stepping water.')
}

/** Initialize a caller-owned renderer and reject Three's automatic WebGL fallback. */
export async function initWaterRenderer(renderer:unknown):Promise<WebGPURenderer>{
  assertRenderer(renderer)
  assertBackend(renderer)
  if(!renderer.hasInitialized()){
    if(!globalThis.navigator?.gpu)
      throw Error('WebGPU is unavailable. Open on HTTPS or localhost in a browser with WebGPU enabled.')
    try{await renderer.init()}
    catch(cause){throw Error('WebGPU renderer initialization failed. Check browser WebGPU support and adapter availability.',{cause})}
  }
  assertWaterRenderer(renderer)
  return renderer
}
