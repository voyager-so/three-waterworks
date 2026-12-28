import type { WebGPURenderer } from 'three/webgpu'
import { createSpectrumPass, evolveSpectrum, makeSpectrum } from '../src/spectral/spectrum'
import { createInverseFFT } from '../src/spectral/ifft'

/** Exercise evolution, packing and normalized in-place transforms together. */
export async function checkSpectrumGPU(renderer: WebGPURenderer) {
  const n = 128
  const spectrum = makeSpectrum({ size: n, length: 256, direction: -.42, seed: 31 })
  const pass = createSpectrumPass(spectrum)
  const a = createInverseFFT(n, pass.a), b = createInverseFFT(n, pass.b)
  let error = 0, rms = 0
  try {
    for (const time of [0, 3.25]) {
      pass.update(renderer, time)
      a.run(renderer)
      b.run(renderer)
      const first = new Float32Array(await renderer.getArrayBufferAsync(pass.a))
      const second = new Float32Array(await renderer.getArrayBufferAsync(pass.b))
      const [u, v] = evolveSpectrum(spectrum, time)
      // Directly sum a few arbitrary lattice samples in double precision.
      for (const position of [0, 37, 1983, n * n - 1]) {
        const x = position % n, z = Math.floor(position / n)
        for (const [source, output] of [[u, first], [v, second]]) {
          for (const channel of [0, 2]) {
            let real = 0, imag = 0
            for (let k = 0; k < n * n; k++) {
              const phase = 2 * Math.PI * ((k % n) * x + Math.floor(k / n) * z) / n
              const p = source[k * 4 + channel], q = source[k * 4 + channel + 1]
              real += p * Math.cos(phase) - q * Math.sin(phase)
              imag += q * Math.cos(phase) + p * Math.sin(phase)
            }
            error = Math.max(error, Math.abs(output[position * 4 + channel] - real / (n * n)),
              Math.abs(output[position * 4 + channel + 1] - imag / (n * n)))
          }
        }
      }
      let energy = 0, spatial = 0
      for (let i = 0; i < first.length; i += 4) {
        const c = spectrum.coefficients
        energy += 2 * (c[i] ** 2 + c[i + 1] ** 2)
        spatial += first[i] ** 2
      }
      rms = Math.sqrt(spatial / (n * n))
      error = Math.max(error, Math.abs(rms - Math.sqrt(energy)))
    }
    if (!(error < 2e-5)) throw Error('Spectral field mismatch ' + error)
    return { error, rms }
  } finally {
    a.dispose()
    b.dispose()
    pass.dispose()
  }
}
