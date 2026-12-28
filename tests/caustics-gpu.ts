import { StorageBufferAttribute, type WebGPURenderer } from 'three/webgpu'
import { Fn, float, instanceIndex, storage, uint, vec3 } from 'three/tsl'
import { createInteractionField } from '../src/interaction'
import { createCaustics } from '../src/caustics'

/** Read back relative irradiance only in this test. The 25.6 m square at
 * seven metres depth covers many folds and the footprint of a centre hit. */
export async function checkCausticsGPU(renderer: WebGPURenderer) {
  const water = createInteractionField({size:257,style:'reef'})
  const caustics = createCaustics(water)
  const size = 256
  const data = new StorageBufferAttribute(size * size, 1)
  const output = storage(data, 'float')
  const probe = Fn(() => {
    const i = instanceIndex
    const x = float(i.mod(uint(size))).sub(size / 2).mul(.1)
    const z = float(i.div(uint(size))).sub(size / 2).mul(.1)
    output.element(i).assign(caustics.sample(vec3(x, -7, z)))
  })().compute(size * size)
  const read = async (time: number) => {
    caustics.update(renderer, time)
    renderer.compute(probe)
    const values = new Float32Array(await renderer.getArrayBufferAsync(data))
    if (values.length !== size * size || !values.every(v => v >= 0 && v <= 7)) {
      throw Error('Invalid reef irradiance')
    }
    return values
  }
  try {
    const rest = await read(2)
    const later = await read(2.38)
    const back = await read(2)
    water.splash(0, 0, 1.3)
    for (let i = 0; i < 25; i++) water.step(renderer,1 / 60)
    const hit = await read(2)
    let mean = 0, power = 0, peak = 0, motion = 0, drift = 0, response = 0
    const inv = 1 / rest.length
    for (let i = 0; i < rest.length; i++) {
      mean += rest[i] * inv
      power += rest[i] ** 2 * inv
      peak = Math.max(peak, rest[i])
      motion += Math.abs(rest[i] - later[i]) * inv
      drift = Math.max(drift, Math.abs(rest[i] - back[i]))
      response += Math.abs(rest[i] - hit[i]) * inv
    }
    const rms = Math.sqrt(power)
    const result = { mean, rms, peak, motion, drift, response }
    // Irradiance is normalized to flat water. Refraction redistributes
    // incident energy into narrow bright folds while preserving its mean.
    if (!(mean > .9 && mean < 1.1 && rms > 1.18 && peak > 3 &&
          motion > .15 && drift < 1e-4 && response > .001)) {
      throw Error('Caustic energy or response mismatch ' + JSON.stringify(result))
    }
    return result
  } finally {
    probe.dispose()
    data.dispose()
    caustics.dispose()
    water.dispose()
  }
}
