import { ACESFilmicToneMapping, PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu'
import { createRuntime } from '../demo/runtime'
import { studies, type StudyID } from '../demo/studies'
import { createWaveBands } from '../src/spectral/bands'

interface SoakOptions {
  cycles?: number
  scenes?: readonly (StudyID | 'fft')[]
  reflections?: boolean
  transmission?: boolean
}

function snapshot(renderer: WebGPURenderer) {
  const m = renderer.info.memory
  return {
    storage: m.storageAttributes, geometry: m.geometries, indices: m.indexAttributes,
    attributes: m.attributes, targets: m.renderTargets, texture: m.textures,
    uniforms: m.uniformBuffers, programs: m.programs, bytes: m.total,
  }
}

/** Run on an isolated, small canvas. Reuse one device across scene cycles
 * so renderer caches and allocations surviving disposal remain observable. */
export async function soakRuntimes({
  cycles = 3, scenes = ['fft', ...studies.map(s => s.id)], reflections = true, transmission = true,
}: SoakOptions = {}) {
  if (!Number.isSafeInteger(cycles) || cycles < 2 || !scenes.length) throw RangeError('Invalid soak')
  const renderer = new WebGPURenderer({ antialias: true })
  renderer.toneMapping = ACESFilmicToneMapping
  renderer.setSize(160, 90)
  await renderer.init()
  try {
    if (!('isWebGPUBackend' in renderer.backend)) throw Error('WebGPU required')
    const device = (renderer.backend as unknown as {device: GPUDevice}).device
    const errors: string[] = []
    device.addEventListener('uncapturederror', event => errors.push(event.error.message))
    const scene = new Scene(), camera = new PerspectiveCamera(46, 16 / 9, .05, 1100)
    const records: { scene: string, active: ReturnType<typeof snapshot>, retired: ReturnType<typeof snapshot> }[] = []
    renderer.render(scene, camera)
    await device.queue.onSubmittedWorkDone()
    for (let i = 0; i < cycles * scenes.length; i++) {
      const id = scenes[i % scenes.length]
      let active: ReturnType<typeof snapshot>
      if (id === 'fft') {
        const sea = createWaveBands({ size: 128 })
        try {
          sea.update(renderer, 0)
          sea.update(renderer, .016)
          active = snapshot(renderer)
        } finally { sea.dispose() }
      } else {
        const host = createRuntime(scene, id, transmission, reflections)
        try {
          camera.position.set(1, id === 'dive' ? -3 : 5, 9)
          camera.lookAt(0, id === 'dive' ? -4 : 1, 0)
          const draw = () => {
            host.prepare?.(renderer, camera, true)
            host.update(renderer, 0, true, 1, 1)
            if (host.render) host.render(renderer, camera)
            else renderer.render(scene, camera)
          }
          draw()
          host.splash(1, 1, 1.2)
          host.step(renderer, 1 / 60, true, 1, camera)
          draw()
          active = snapshot(renderer)
        } finally { host.dispose() }
      }
      if (scene.children.length) throw Error('Unexpected child after disposing ' + id)
      renderer.render(scene, camera)
      await device.queue.onSubmittedWorkDone()
      if (errors.length) throw Error(errors.join('\n'))
      const retired = snapshot(renderer)
      const previous = records[i - scenes.length]?.retired
      if (retired.storage !== 0 || (previous && Object.keys(retired).some(k => {
        const key = k as keyof typeof retired
        return retired[key] > previous[key]
      }))) {
        // Copy primitive summaries only. The full resource records point
        // back to the scene and compute nodes, so retaining them skews tests.
        const rows = Array.from(renderer.info.resources, r => ({
          name: r.name, type: r.type, bytes: r.size,
        })).sort((a, b) => b.bytes - a.bytes).slice(0, 12)
        throw Error('Suspected retention ' + JSON.stringify({ id, i, previous, retired, rows }))
      }
      records.push({ scene: id, active, retired })
    }
    return records
  } finally {
    await renderer.dispose()
  }
}
