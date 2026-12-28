import type { WebGPURenderer } from 'three/webgpu'
import { createRiverField } from '../src/river-field'
import { createRiverState, stepRiver, type RiverOptions } from '../src/river-solver'

/** Compare the actual compute dispatch against the CPU finite-volume reference.
 * Readback is intentionally confined to this browser test. */
export async function checkRiverGPU(renderer: WebGPURenderer) {
  const width = 128, height = 256
  const bed = new Float32Array(width * height)
  const stage = bed.slice()
  const run = async (initial: Float32Array, options: Partial<RiverOptions>, frames: number, changeInlet = false) => {
    const reference = initial.slice()
    const temp = initial.slice()
    const field = createRiverField(initial,options)
    try {
      for (let i = 0; i < frames; i++) {
        if (changeInlet && i === 3) {
          options = { ...options, inletStage: 1.55, inletSpeed: 1.7 }
          field.setInlet(1.55, 1.7)
        }
        field.step(renderer, 1 / 60)
        stepRiver(reference, temp, 1 / 120, options)
        stepRiver(temp, reference, 1 / 120, options)
      }
      const data = new Float32Array(await renderer.getArrayBufferAsync(field.state))
      const labels = new Float32Array(await renderer.getArrayBufferAsync(field.foam))
      if (data.length !== reference.length || labels.length !== data.length) {
        throw Error('Incorrect river state or tracer dimensions')
      }
      let error = 0, worst = 0, foam = 0
      for (let i = 0; i < data.length; i++) {
        const delta = Math.abs(data[i] - reference[i])
        if (delta > error) { error = delta; worst = i }
        if (!Number.isFinite(delta) || !Number.isFinite(labels[i])) throw Error('Nonfinite river channel at ' + i)
        if (i % 4 === 3 && delta !== 0) throw Error('Bed elevation changed')
        if (i % 4 === 0) {
          if (data[i] < 0 || labels[i] < 0 || labels[i] > 1) throw Error('Invalid depth or foam at cell ' + i / 4)
          foam = Math.max(foam, labels[i])
        }
      }
      if (error > 5e-5) {
        throw Error('River GPU mismatch at ' + worst + ' CPU=' + reference[worst] + ' GPU=' + data[worst])
      }
      return { error, foam }
    } finally {
      field.dispose()
    }
  }
  // A still lake interrupted by dry islands. Exactly representable bed and
  // stage heights isolate the well-balanced property from input rounding.
  for (let i = 0; i < bed.length; i++) {
    bed[i] = Math.round(7 * Math.sin(i % width * .14) + 6 * Math.sin(Math.floor(i / width) * .12)) / 16
  }
  const lake = await run(createRiverState(bed,.5), { outletClosed: true }, 3)
  if (lake.error > 1e-6 || lake.foam !== 0) throw Error('GPU lake at rest drifted')

  // Staggered channel banks and a transverse jump exercise dry-face flux,
  // nonzero lateral momentum, inlet and outlet ghosts and Manning drag.
  for (let i = 0; i < bed.length; i++) {
    const z = Math.floor(i / width), x = i % width - 64
    const offset = (x - 11 * Math.sin(z * .12)) / 24
    bed[i] = 1 - z / height + offset ** 2
    stage[i] = 1 - z / height + (z < 120 ? .94 : .42)
  }
  const stream = createRiverState(bed,stage,{velocityZ:1.8})
  for (let i = 0; i < bed.length; i++) stream[i * 4 + 1] = .38 * Math.cos(i * .29) * stream[i * 4]
  const transient = await run(stream, { inletStage: 1.8, inletSpeed: 2.3, manning: .047, outletStage: .53 }, 7, true)
  if (transient.foam < .01) throw Error('Missing churn at the hydraulic jump')
  return { lake, transient }
}
