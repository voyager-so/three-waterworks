import { StorageBufferAttribute, type Node, type WebGPURenderer } from 'three/webgpu'
import { Fn, instanceIndex, storage, uniform, wgslFn } from 'three/tsl'

export interface SpectrumOptions {
  /** Number of samples along each axis, power of two. */
  size: number
  /** Period of the square patch in metres. */
  length: number
  /** Wind speed in m/s at ten metres above water. */
  windSpeed?: number
  /** Direction of travel in radians from +X toward +Z. */
  direction?: number
  /** Distance over which the wind blows in metres. */
  fetch?: number
  /** Uniform still-water depth in metres. */
  depth?: number
  /** Use independent integer seeds for overlapping cascades. */
  seed?: number
  /** Include wavelengths in [minWavelength, maxWavelength), metres. */
  minWavelength?: number
  maxWavelength?: number
  /** Horizontal orbital displacement scale. Positive compresses crests. */
  choppiness?: number
}

export interface Spectrum {
  size: number
  length: number
  /** Each texel contains h0(k) and conjugate(h0(-k)), in metres. */
  coefficients: Float32Array
  /** kx, kz, angular frequency, choppiness * coth(kd) / k. */
  dispersion: Float32Array
  /** Expected mean square elevation of the represented modes, m². */
  variance: number
}

const gravity = 9.81
const capillary = .073 / 1025 // surface tension / seawater density
const tau = 2 * Math.PI

/** Fetch-limited JONSWAP with TMA finite-depth attenuation. Surface tension
 * enters the dispersion and its derivative. The short-wave tail remains an
 * extrapolation of JONSWAP, not a separate wind-ripple source model. */
export function makeSpectrum(options: SpectrumOptions): Spectrum {
  return seedSpectrum(options,false)
}

// Elfouhaily et al. (1997), omnidirectional curvature spectrum. B(k)
// is mean square slope per d ln k. Use U10 with a linear drag law.
function curvature(wind:number,fetch:number){
  const age=.84/Math.tanh((gravity*fetch/(wind*wind*22000))**.4)**.75
  const cp=wind/age,kp=gravity/(cp*cp)
  const gamma=1.7+6*Math.log10(Math.max(1,age))
  const sigma=.08*(1+4/age**3)
  const ratio=wind*Math.sqrt(.001*(.8+.065*wind))/.23
  const alpha=.005*Math.max(0,1+(ratio<1?1:3)*Math.log(ratio))
  return (k:number)=>{
    const c=Math.sqrt(gravity*(1+(k/370)**2)/k)
    const r=Math.sqrt(k/kp)-1
    const peak=Math.exp(-1.25*(kp/k)**2)*gamma**Math.exp(-.5*(r/sigma)**2)
    const gravityTail=.003*Math.sqrt(age)*cp*Math.exp(-age*r/Math.sqrt(10))
    const shortTail=alpha*.23*Math.exp(-.25*(k/370-1)**2)
    return peak*(gravityTail+shortTail)/c
  }
}

export function seedSpectrum(options:SpectrumOptions,unified:boolean):Spectrum {
  const {
    size: n, length, windSpeed = 10, direction = .7, fetch = 100000, depth = 100,
    seed = 1, minWavelength = 0, maxWavelength = Infinity, choppiness = 1.1,
  } = options
  if (!Number.isInteger(n) || n < 4 || n > 4096 || (n & (n - 1)) !== 0) {
    throw RangeError('Expected a power-of-two spectrum size in [4,4096]')
  }
  if (![length, windSpeed, direction, fetch, depth, minWavelength, choppiness].every(Number.isFinite)
    || !Number.isSafeInteger(seed) || length <= 0 || windSpeed <= 0 || fetch <= 0 || depth <= 0
    || minWavelength < 0 || !(maxWavelength > minWavelength)) throw RangeError('Invalid spectrum parameters')

  const coefficients = new Float32Array(n * n * 4)
  const dispersion = new Float32Array(n * n * 4)
  const g = gravity
  const alpha = .076 * (windSpeed * windSpeed / (g * fetch)) ** .22
  const peak = 22 * Math.cbrt(g * g / (windSpeed * fetch))
  const dx = Math.cos(direction), dz = Math.sin(direction)
  const friction = windSpeed * Math.sqrt(.001 * (.8 + .065 * windSpeed))
  const tail = unified ? curvature(windSpeed,fetch) : null
  // In a short fetch the gravity peak can approach the 16 m crossover.
  // Retain the peak and its shoulders until the shorter gravity waves,
  // then hand off to the same capillary tail. U10 / cp is inverse age.
  const young = unified ? Math.min(1, Math.max(0, (windSpeed * peak / g - 2.25) / .6)) : 0
  const dk = tau / length
  let variance = 0
  // Fixed sequence per grid point, including discarded bands. Splitting one
  // grid into disjoint bands with the same seed reproduces its coefficients.
  let state = seed >>> 0
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let h = Math.imul(state ^ (state >>> 15), 1 | state)
    h ^= h + Math.imul(h ^ (h >>> 7), h | 61)
    return ((h ^ (h >>> 14)) >>> 0) / 4294967296
  }
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const a = random(), b = random()
      const i = 4 * (z * n + x)
      const ix = x < n / 2 ? x : x - n
      const iz = z < n / 2 ? z : z - n
      const radius = Math.sqrt(ix * ix + iz * iz)
      // Radial Nyquist cut removes self-conjugate modes and keeps derivatives
      // odd across k=0. DC is zero, fixing the mean water level.
      if (radius === 0 || radius >= n / 2) continue
      const wavelength = length / radius
      if (wavelength < minWavelength || wavelength >= maxWavelength) continue
      const k = radius * dk
      const kd = k * depth
      const th = Math.tanh(kd)
      const restoring = (g + capillary * k * k) * k
      const omega = Math.sqrt(restoring * th)
      const group = ((g + 3 * capillary * k * k) * th + restoring * depth * (1 - th * th)) / (2 * omega)
      dispersion[i] = ix * dk
      dispersion[i + 1] = iz * dk
      dispersion[i + 2] = omega
      dispersion[i + 3] = choppiness / (k * th)

      // Elfouhaily et al. (1997) second harmonic. Keep the forward
      // hemisphere for travelling modes and normalize over pi radians.
      // Short gravity waves spread across wind, tightening again at
      // the minimum phase speed of the gravity-capillary branch.
      const cosine = (ix * dx + iz * dz) / radius
      if (cosine <= 0) continue
      const speed = omega / k
      const delta = Math.tanh(.173 + 4 * (speed * peak / g) ** 2.5
        + .13 * (friction / .23) * (.23 / speed) ** 2.5)
      // Above the peak, young seas carry two oblique systems. The
      // fourth harmonic shifts energy to either side of the wind while
      // preserving the angular integral (both harmonics have zero mean).
      const second = 2 * cosine * cosine - 1
      const oblique = Math.min(1, Math.max(0, (omega / peak - 1) * 2))
      const split = young * .63 * oblique * Math.min(1, Math.max(0, (wavelength-1)/2))
      const spread = (1 + (1-split) * delta * second - split * .84 * (2*second*second-1)) / Math.PI
      const sigma = omega < peak ? .07 : .09
      const r = Math.exp(-.5 * ((omega - peak) / (sigma * peak)) ** 2)
      const density = alpha * g * g * omega ** -5 * Math.exp(-1.25 * (peak / omega) ** 4) * 3.3 ** r
      const tma = th * th / (1 + (kd < 20 ? 2 * kd / Math.sinh(2 * kd) : 0))
      // dω dθ = (dω/dk) dkx dkz / k. Each travelling mode contributes
      // 2|h0|² to variance after adding the Hermitian mirror.
      // Preserve fetch-limited swell. Blend in power before the first
      // handoff. A Cartesian cell covers dk²/k² in (ln k, angle).
      let energy = density * tma * spread * group * dk * dk / k
      if (tail && (wavelength < 16 || windSpeed < 7)) {
        const transition = Math.max(0, Math.min(1, (16-wavelength)/6))
        const short = Math.max(0, Math.min(1, (6-wavelength)/5))
        const blend = Math.min(1, Math.max((7-windSpeed)/3, transition + young*(short-transition)))
        const response = Math.exp(-((k * length / n) ** 2) / 6)
        // Bilinear reconstruction attenuates power by sinc^4.
        // Leave the high ripple tail to the mip second moments.
        const correction = 1 / Math.max(length >= 8 ? .65 : .86, response)
        const breeze = Math.min(1, Math.max(0, (windSpeed - 4) / 6))
        // Allow for cofactor steepening in the middle patch and
        // the lower integrated Cox–Munk limit in light winds.
        const scale = length === 64 ? .9 : .89 + .11 * breeze
        const unifiedEnergy = scale * tail(k) * correction * tma * spread * dk * dk / k ** 4
        energy += blend * (unifiedEnergy - energy)
      }
      variance += energy
      // Keep random phases, but stratify power in the short-wave
      // grids. A sparse inner annulus otherwise gets dominated by
      // just a few exponential draws, repeating every tile.
      const draw = tail && wavelength < 16 ? 1 : -Math.log1p(-a)
      const amplitude = Math.sqrt(.5 * energy * draw)
      coefficients[i] = amplitude * Math.cos(tau * b)
      coefficients[i + 1] = amplitude * Math.sin(tau * b)
      const mirror = 4 * (((n - z) % n) * n + (n - x) % n)
      coefficients[mirror + 2] = coefficients[i]
      coefficients[mirror + 3] = -coefficients[i + 1]
    }
  }
  return { size: n, length, coefficients, dispersion, variance }
}

/** CPU oracle. Each complex IFFT yields two real fields by linearity:
 * IFFT(F + iG) = f + ig. DC is first. Use positive exponent and divide by
 * n² after the transform. A = (height, Dx, Dz, hx), B = (hz, Dxx, Dxz, Dzz).
 * Derivatives of horizontal displacement exclude the identity matrix. */
export function evolveSpectrum(spectrum: Spectrum, time: number): [Float32Array, Float32Array] {
  if (!Number.isFinite(time)) throw RangeError('Invalid spectrum time')
  const { coefficients: c, dispersion: d, size: n } = spectrum
  const a = new Float32Array(c.length), b = new Float32Array(c.length)
  const scale = n * n
  for (let i = 0; i < c.length; i += 4) {
    const x = d[i], z = d[i + 1], phase = d[i + 2] * time, chop = d[i + 3]
    const cos = Math.cos(phase), sin = Math.sin(phase)
    // h0(k) exp(-iωt) + conjugate(h0(-k)) exp(iωt)
    const re = scale * ((c[i] + c[i + 2]) * cos + (c[i + 1] - c[i + 3]) * sin)
    const im = scale * ((c[i + 1] + c[i + 3]) * cos - (c[i] - c[i + 2]) * sin)
    const dx = x * chop, dz = z * chop
    a[i] = re * (1 - dx)
    a[i + 1] = im * (1 - dx)
    a[i + 2] = -z * chop * im - x * re
    a[i + 3] = z * chop * re - x * im
    b[i] = -im * (z - x * dx)
    b[i + 1] = re * (z - x * dx)
    b[i + 2] = -x * dz * re + z * dz * im
    b[i + 3] = -x * dz * im - z * dz * re
  }
  return [a, b]
}

const wave = wgslFn(`fn waveAmplitude(c:vec4f, omega:f32, t:f32, scale:f32)->vec2f{
  let angle=omega*t;
  let delta=c.xy-c.zw;
  // Preserve spectral energy on adapters with approximate trigonometry.
  let rotation=normalize(vec2f(cos(angle),sin(angle)));
  return scale*((c.xy+c.zw)*rotation.x+vec2f(delta.y,-delta.x)*rotation.y);
}`)

const packA = wgslFn(`fn wavePackA(h:vec2f,d:vec4f)->vec4f{
  let ih=vec2f(-h.y,h.x);
  return vec4f(h*(1.-d.x*d.w), ih*(d.y*d.w)-h*d.x);
}`)

const packB = wgslFn(`fn wavePackB(h:vec2f,d:vec4f)->vec4f{
  let ih=vec2f(-h.y,h.x);
  return vec4f(ih*(d.y-d.x*d.x*d.w), -(h*d.x+ih*d.y)*(d.y*d.w));
}`)

/** One dispatch writes both inputs for a pair of dual-complex inverse FFTs.
 * The buffers may be transformed in place between calls to update(). */
export function createSpectrumDispatch({ size, coefficients, dispersion }: Spectrum) {
  const count = size * size
  const seed = new StorageBufferAttribute(coefficients, 4)
  const info = new StorageBufferAttribute(dispersion, 4)
  const a = new StorageBufferAttribute(count, 4), b = new StorageBufferAttribute(count, 4)
  const t = uniform(0), scale = uniform(count)
  const c = storage(seed, 'vec4').toReadOnly(), d = storage(info, 'vec4').toReadOnly()
  const first = storage(a, 'vec4'), second = storage(b, 'vec4')
  const pass = Fn(() => {
    const i = instanceIndex
    const mode = d.element(i).toVar()
    const h = (wave({ c: c.element(i), omega: mode.z, t, scale }) as Node<'vec2'>).toVar()
    first.element(i).assign(packA({ h, d: mode }))
    second.element(i).assign(packB({ h, d: mode }))
  })().compute(count).setName('Spectral wave evolution')
  let disposed = false
  return {
    a, b, pass,
    prepare(time: number) {
      if (disposed) throw Error('Spectrum pass has been disposed')
      if (!Number.isFinite(time)) throw RangeError('Invalid spectrum time')
      t.value = time
    },
    dispose() {
      if (disposed) return
      disposed = true
      pass.dispose()
      for (const buffer of [seed, info, a, b]) buffer.dispose()
    },
  }
}

/** Standalone evolution keeps the same API as the batched ocean. */
export function createSpectrumPass(spectrum: Spectrum) {
  const { a, b, pass, prepare, dispose } = createSpectrumDispatch(spectrum)
  return {
    a, b,
    update(renderer: WebGPURenderer, time: number) {
      prepare(time)
      renderer.compute(pass)
    },
    dispose,
  }
}
