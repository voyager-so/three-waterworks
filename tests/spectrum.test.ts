import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSpectrumPass, evolveSpectrum, makeSpectrum, seedSpectrum } from '../src/spectral/spectrum'

const close = (a: number, b: number, tolerance = 1e-6) => {
  assert.ok(Math.abs(a - b) <= tolerance, String(a) + ' differs from ' + b)
}

// A single cosine gives an analytic answer for the signs of displacement,
// the direction of travel, all four derivatives and both complex packings.
test('a travelling wave steepens the crest and packs eight real fields', () => {
  const n = 16
  const s = makeSpectrum({ size: n, length: 16, depth: 3, choppiness: .9 })
  s.coefficients.fill(0)
  const pos = 4 * (2 * n + 1), neg = 4 * ((n - 2) * n + n - 1)
  s.coefficients[pos] = .5
  s.coefficients[neg + 2] = .5
  const kx = 2 * Math.PI / 16, kz = 2 * kx, k = Math.hypot(kx, kz)
  const chop = .9 / (k * Math.tanh(k * 3))
  for (const angle of [0, .42, Math.PI / 2]) {
    const [a, b] = evolveSpectrum(s, angle / s.dispersion[pos + 2])
    const got = [a, b].flatMap(field => [0, 1, 2, 3].map(j => (field[pos + j] + field[neg + j]) / n ** 2))
    const h = Math.cos(angle), d = Math.sin(angle)
    const expected = [h, kx * chop * d, kz * chop * d, kx * d,
      kz * d, -kx * kx * chop * h, -kx * kz * chop * h, -kz * kz * chop * h]
    for (let j = 0; j < 8; j++) close(got[j], expected[j])
  }
})

test('seeded bands add without double counting endpoints or changing the random phases', () => {
  const options = { size: 64, length: 128, seed: 2034 }
  const all = makeSpectrum(options)
  const first = makeSpectrum({ ...options, minWavelength: 16 })
  const second = makeSpectrum({ ...options, maxWavelength: 16 })
  close(first.variance + second.variance, all.variance, 1e-12)
  for (let i = 0; i < all.coefficients.length; i++) {
    close(first.coefficients[i] + second.coefficients[i], all.coefficients[i], 0)
  }
  const other = makeSpectrum({ ...options, seed: 2035 })
  assert.notDeepEqual(other.coefficients, all.coefficients)
  assert.deepEqual(other.dispersion, all.dispersion)
})

test('RMS from an ensemble of random realisations matches the discrete spectral variance', () => {
  let variance = 0, energy = 0
  for (let seed = 1; seed <= 64; seed++) {
    const s = makeSpectrum({ size: 64, length: 256, seed })
    variance += s.variance
    const c = s.coefficients
    for (let i = 0; i < c.length; i += 4) energy += 2 * (c[i] ** 2 + c[i + 1] ** 2)
  }
  close(Math.sqrt(energy / variance), 1, .04)
})

test('directional energy converges to the one-dimensional deep-water JONSWAP integral', () => {
  const s = makeSpectrum({ size: 256, length: 1024, depth: 1000, windSpeed: 10, fetch: 100000 })
  const peak = 22 * Math.cbrt(9.81 ** 2 / 1e6)
  const alpha = .076 * (100 / 981000) ** .22
  let integral = 0
  for (let i = 0; i < 20000; i++) {
    const w = (i + .5) / 1000
    const width = peak * (w < peak ? .07 : .09)
    const gamma = 3.3 ** Math.exp(-.5 * ((w - peak) / width) ** 2)
    integral += .001 * alpha * 9.81 ** 2 / w ** 5 * Math.exp(-1.25 * (peak / w) ** 4) * gamma
  }
  close(s.variance / integral, 1, .025)
})

test('finite depth attenuates swell and surface tension increases ripple frequency', () => {
  const deep = makeSpectrum({ size: 128, length: 512 })
  const shallow = makeSpectrum({ size: 128, length: 512, depth: 3 })
  assert.ok(shallow.variance < .5 * deep.variance)
  assert.ok(shallow.dispersion[6] < deep.dispersion[6])
  const ripples = makeSpectrum({ size: 128, length: .5 })
  const k = 2 * Math.PI * 32 / .5
  assert.ok(ripples.dispersion[4 * 32 + 2] > 1.4 * Math.sqrt(9.81 * k))
})

test('rejects invalid grids, parameters and nonfinite evolution times', () => {
  const base = { size: 64, length: 16 }
  for (const bad of [{ size: 33 }, { length: -1 }, { depth: 0 }, { minWavelength: 2, maxWavelength: 1 },
    { seed: NaN }, { direction: Infinity }, { windSpeed: 0 }, { fetch: 0 }]) {
    assert.throws(() => makeSpectrum({ ...base, ...bad }), RangeError)
  }
  const s = makeSpectrum(base)
  assert.throws(() => evolveSpectrum(s, Infinity), RangeError)
  const pass = createSpectrumPass(s)
  pass.dispose()
  pass.dispose()
})

test('short-fetch gravity waves spread across wind without losing peak energy', () => {
  for (const direction of [.13, .78, 1.21]) {
    const options = { size: 256, length: 128, direction, windSpeed: 21, fetch: 8200, minWavelength: 3, maxWavelength: 9 }
    const { coefficients: c, dispersion: d, variance } = seedSpectrum(options, true)
    let cross = 0, total = 0
    for (let i = 0; i < c.length; i += 4) {
      const energy = 2 * (c[i] ** 2 + c[i + 1] ** 2)
      cross += energy * (d[i] * Math.sin(direction) - d[i + 1] * Math.cos(direction)) ** 2
      total += energy * (d[i] ** 2 + d[i + 1] ** 2)
    }
    close(variance / makeSpectrum(options).variance, 1, .1)
    assert.ok(cross / total > .38 && cross / total < .5)
  }
})
