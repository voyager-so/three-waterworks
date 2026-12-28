export type WaterBackend='webgpu'|'webgl2'|'static'

export interface WaterCapabilities {
  backend:WaterBackend
  /** Human-readable explanation of the selected path. */
  reason:string
  /** Waterworks features unavailable on the selected path. */
  missing:readonly string[]
}

const computeFeatures=[
  'spectral waves and ripple FFTs',
  'interactive wakes, splashes and wave pressure',
  'breaking surf, river and basin solvers',
  'particle water and spray',
  'scene reflections and refraction',
] as const

/** Probe this browser without taking over the application's canvas or starting a solver. */
export async function detectWaterCapabilities():Promise<WaterCapabilities>{
  let reason='WebGPU is unavailable. Use HTTPS or localhost with WebGPU enabled.'
  if(globalThis.navigator?.gpu){
    try{
      // Match the feature level Three r188 requests, then distinguish a
      // core device from a compatibility-only one before compiling WGSL.
      const options:GPURequestAdapterOptions & {featureLevel:'compatibility'}={
        featureLevel:'compatibility',powerPreference:'high-performance',
      }
      const adapter=await navigator.gpu.requestAdapter(options)
      if(adapter?.features.has('core-features-and-limits'))
        return {backend:'webgpu',reason:'A core WebGPU adapter is available.',missing:[]}
      reason=adapter?'WebGPU is limited to compatibility mode. Waterworks requires core WebGPU limits.':
        'This browser could not supply a WebGPU adapter.'
    }catch{
      reason='The WebGPU adapter probe failed.'
    }
  }
  try{
    const context=globalThis.document?.createElement('canvas').getContext('webgl2')
    if(context && !context.isContextLost()){
      context.getExtension('WEBGL_lose_context')?.loseContext()
      return {backend:'webgl2',reason,missing:computeFeatures}
    }
  }catch{
    // A disabled or denied context leaves the static presentation usable.
  }
  return {backend:'static',reason:reason+' WebGL 2 is also unavailable.',
    missing:['live ocean rendering',...computeFeatures]}
}
