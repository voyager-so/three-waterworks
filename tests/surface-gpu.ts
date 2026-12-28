import {
  Color, PerspectiveCamera, RenderTarget, Scene, StorageBufferAttribute, Vector3,
  type WebGPURenderer,
} from 'three/webgpu'
import { Fn, instanceIndex, storage, uniform, wgslFn } from 'three/tsl'
import { createOcean } from '../src'
import { createSurface } from '../src/surface'
import { sampleWaves, swellWGSL } from '../src/waves'

/** Probe independent of rasterization. Compare to CPU finite differences to
 * exercise both the nonlinear second harmonic and the shader's analytic slopes.
 */
async function checkSwell(renderer: WebGPURenderer) {
  let heightError = 0
  let slopeError = 0
  const count = 128
  for (const style of ['reef','storm','sunset'] as const) {
    const output = new StorageBufferAttribute(count, 4)
    const result = storage(output, 'vec4')
    const probe = wgslFn(`fn sampleSwell(i: u32) -> vec4f {
      let p = vec2f(f32(i % 16u)*4.-30., f32(i / 16u)*8.-28.);
      let t = f32(i)*0.375;
      var swell = vec3f(0.);
      ${swellWGSL(style)}
      return vec4f(swell,1.);
    }`)
    const pass = Fn(() => {
      result.element(instanceIndex).assign(probe(instanceIndex))
    })().compute(count)
    try {
      renderer.compute(pass)
      const values = new Float32Array(await renderer.getArrayBufferAsync(output))
      const eps = 0.0001
      for (let i=0; i<count; ++i) {
        const x = (i%16)*4-30, z = Math.floor(i/16)*8-28, t = i*0.375
        const h = (u: number,v: number) => sampleWaves(u,v,t,style)
        const dx = (h(x+eps,z)-h(x-eps,z))/(2*eps)
        const dz = (h(x,z+eps)-h(x,z-eps))/(2*eps)
        heightError = Math.max(heightError,Math.abs(values[i*4]-h(x,z)))
        slopeError = Math.max(slopeError,Math.abs(values[i*4+1]-dx),Math.abs(values[i*4+2]-dz))
      }
    } finally {
      pass.dispose()
      output.dispose()
    }
  }
  if (!(heightError < 0.0005 && slopeError < 0.0005)) {
    throw new Error('Swell mismatch: '+JSON.stringify({heightError,slopeError}))
  }
  return {heightError,slopeError}
}

/** Warm an offscreen target, render with and without the optional reflection
 * pass, and require the render target count to return to baseline both times.
 */
function checkReflectionDisposal(renderer: WebGPURenderer) {
  const scene = new Scene()
  const camera = new PerspectiveCamera(50,1,0.1,900)
  camera.position.set(9,5,14)
  camera.lookAt(0,0,0)
  const field = new StorageBufferAttribute(32*32,4)
  const previous = renderer.getRenderTarget()
  const target = new RenderTarget(64,64)
  try {
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    const memory = renderer.info.memory
    const baseline = memory.renderTargets, textures = memory.textures
    for (const enabled of [false,true]) {
      const surface = createSurface(field,uniform(0),{style:'reef',size:32,reflections:enabled,transmission:enabled})
      scene.add(surface.water,surface.sky)
      try {
        renderer.render(scene,camera)
        if (memory.renderTargets !== baseline + Number(enabled)) {
          throw new Error('Unexpected reflection target count: '+(memory.renderTargets-baseline))
        }
      } finally {
        surface.dispose()
      }
      if (memory.textures !== textures) throw new Error('Surface leaked textures: '+(memory.textures-textures))
      if (memory.renderTargets !== baseline) throw new Error('Reflection render target leaked')
    }
  } finally {
    renderer.setRenderTarget(previous)
    target.dispose()
    field.dispose()
  }
}

// Look straight down on flat water with black surroundings, no sunlight
// or crest scattering. Each linear channel scales by .70 * (1 - .021)
// before 8-bit rounding. At t=0 the shelf weight at the origin is .54.
async function checkBodyColor(renderer:WebGPURenderer){
  const scene=new Scene(),camera=new PerspectiveCamera(50,1,.1,100)
  scene.background=new Color(0)
  camera.rotation.x=-Math.PI/2
  camera.position.y=4
  const target=new RenderTarget(1,1),previous=renderer.getRenderTarget()
  const sun={direction:new Vector3(1,1,0),intensity:0}
  const make=(deepColor?:Color,shallowColor?:Color)=>createOcean(scene,{
    sky:false,spray:false,size:33,meshDensity:1,swellScale:0,
    lighting:{sun,scattering:new Color(0),deepColor,shallowColor},
  })
  async function expect(x:number,expected:number[]){
    camera.position.x=x
    renderer.render(scene,camera)
    const pixel=await renderer.readRenderTargetPixelsAsync(target,0,0,1,1)
    if(expected.some((c,i)=>Math.abs(c-pixel[i])>1))
      throw Error(`Ocean at x=${x}: expected ${expected}, got ${pixel}`)
  }
  try{
    renderer.setRenderTarget(target)
    // Original reef shelf at the origin and beyond its 28 m radius.
    const reef=make()
    try{
      await expect(0,[1,53,45])
      await expect(40,[0,8,18])
    }finally{reef.dispose()}

    const deep=new Color(1,0,0),custom=make(deep)
    try{
      await expect(0,[175,0,0])
      deep.setRGB(0,1,0)
      await expect(0,[0,175,0])
    }finally{custom.dispose()}

    const shallow=new Color(0,0,1),shelf=make(deep,shallow)
    try{
      await expect(0,[0,80,94])
      shallow.setRGB(1,0,0)
      await expect(0,[94,80,0])
      await expect(40,[0,175,0])
    }finally{shelf.dispose()}
  }finally{
    renderer.setRenderTarget(previous)
    target.dispose()
  }
}

export async function checkSurfaceGPU(renderer: WebGPURenderer) {
  checkReflectionDisposal(renderer)
  await checkBodyColor(renderer)
  return checkSwell(renderer)
}
