import { PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu'
import { createOcean, type WaterStyle } from '../src'
import { createScenery } from '../demo/scenery'

/**
 * Development-only test, run in a browser against Vite. Uses an isolated
 * WebGPU device and an offscreen canvas so the interactive lab is unchanged.
 * See docs/SOAK.md for the invocation and interpretation of the results.
 */
export async function runSoak({ ticks = 600, size = 257, cycles = 2, reflections = true } = {}) {
  if (![ticks,size,cycles].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('Invalid soak options')
  const renderer = new WebGPURenderer({antialias:true})
  renderer.setSize(320,180)
  await renderer.init()
  try {
    if (!('isWebGPUBackend' in renderer.backend)) throw Error('WebGPU unavailable')
    const device = (renderer.backend as unknown as {device: GPUDevice}).device
    const errors: string[] = []
    device.addEventListener('uncapturederror', event => errors.push(event.error.message))
    const scene = new Scene()
    const camera = new PerspectiveCamera(46,16/9,0.1,1100)
    camera.position.set(9,5,14)
    camera.lookAt(0,.85,0)
    let maxHeight = 0, maxVelocity = 0, maxFoam = 0, maxMeanHeight = 0
    let readbacks = 0, impacts = 0, elapsedTicks = 0
    const stats = () => {
      const m = renderer.info.memory
      return {
        geometries: m.geometries, attributes: m.attributes, indices: m.indexAttributes,
        storage: m.storageAttributes, uniforms: m.uniformBuffers, programs: m.programs,
        textures: m.textures, targets: m.renderTargets, trackedBytes: m.total,
      }
    }
    const samples: (ReturnType<typeof stats> & {style: WaterStyle})[] = []
    const styles: WaterStyle[] = ['storm','reef','sunset']
    for (let run=0; run<cycles*styles.length; run++) {
      const style = styles[run%styles.length]
      const scenery = createScenery(scene,style)
      const ocean = createOcean(scene,{size,style,rocks:scenery.rocks,reflections})
      const frames = run === 0 ? ticks : 8
      try {
        // Match a paused cold start, where render is the first buffer consumer.
        renderer.render(scene,camera)
        for (let i=1; i<=frames; i++) {
          const t = i/60
          const hull = scenery.update(t)
          if (i%11===1) {
            const a = t*4
            ocean.splash(4*Math.cos(a),3*Math.sin(a),1.4)
            impacts++
          }
          ocean.step(renderer,1/60,{boat:hull})
          elapsedTicks++
          if (i%60!==0 && i!==frames) continue
          renderer.render(scene,camera)
          const values = new Float32Array(await renderer.getArrayBufferAsync(ocean.simulation.field))
          readbacks++
          if (values.length!==size*size*4) throw Error('Incorrect field size')
          let sum = 0, foam = 0
          for (let j=0; j<values.length; j+=4) {
            const h = values[j]
            const velocity = Math.max(Math.abs(values[j+1]), Math.abs(values[j+2]))
            const f = values[j+3]
            if (!(Math.abs(h)<=.951 && velocity<=2 && f>=0 && f<=1)) {
              throw Error(`Out of range or NaN at ${style} tick ${i}, cell ${j/4}`)
            }
            sum += h
            foam = Math.max(foam,f)
            maxVelocity = Math.max(maxVelocity,velocity)
            maxHeight = Math.max(maxHeight,Math.abs(h))
          }
          if (foam<.1) throw Error(`No foam at ${style} tick ${i}`)
          maxFoam = Math.max(maxFoam,foam)
          maxMeanHeight = Math.max(maxMeanHeight,Math.abs(sum)/(size*size))
        }
        if (Math.abs(ocean.time-frames/60)>1e-6) throw Error('Clock drift')
      } finally {
        ocean.dispose()
        scenery.dispose()
      }
      if (scene.children.length!==0) throw Error('Objects left in the scene after disposal')
      renderer.render(scene,camera)
      await device.queue.onSubmittedWorkDone()
      if (errors.length) throw Error(errors.join('\n'))
      const snapshot = stats()
      if (snapshot.storage !== 0) throw Error('Water storage survived disposal')
      const baseline = samples[run-styles.length]
      if (baseline) {
        for (const key of Object.keys(snapshot) as (keyof typeof snapshot)[]) {
          if (snapshot[key] > baseline[key]) {
            throw Error(`${style} retained ${key} after disposal: ${baseline[key]} → ${snapshot[key]}`)
          }
        }
      }
      samples.push({ style,...snapshot })
    }
    return {size,reflections,elapsedTicks,impacts,readbacks,maxHeight,maxMeanHeight,maxVelocity,maxFoam,samples}
  } finally {
    renderer.dispose()
  }
}
