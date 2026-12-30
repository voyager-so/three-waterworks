import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRiverState, riverTimeStep, stepRiver, type RiverOptions } from '../src/river-solver'

function march(state: Float32Array, steps: number, dt: number, options: Partial<RiverOptions>) {
  let next: Float32Array = new Float32Array(state.length)
  for (let i = 0; i < steps; i++) {
    assert.ok(dt <= riverTimeStep(state, options))
    stepRiver(state, next, dt, options)
    const previous = state
    state = next
    next = previous
  }
  return state
}

function mass(state: Float32Array) {
  let sum = 0
  for (let i = 0; i < state.length; i += 4) {
    assert.ok(state[i] >= 0)
    sum += state[i]
  }
  return sum
}

test('lake at rest stays balanced across wet steps and dry islands', () => {
  const width = 33, height = 23
  const bed = Float32Array.from({ length: width * height },
    (_, i) => Math.sin(i / width) * .7 + Math.cos(i % width) * .55)
  const initial = createRiverState(bed,.47)
  const result = march(initial.slice(), 240, 1 / 120, { width, height, outletClosed: true })
  for (let i = 0; i < result.length; i++) assert.ok(Math.abs(result[i] - initial[i]) < 2e-6)
})

test('a released mound spreads over the dry bed without losing water at closed walls', () => {
  const width = 37, height = 19
  const bed = new Float32Array(width * height)
  const surface = bed.map((_, i) => Math.hypot(i % width - 6, Math.floor(i / width) - 8) < 5 ? 1 : 0)
  const state = createRiverState(bed,surface)
  const initial = mass(state)
  const result = march(state, 300, 1 / 120, { width, height, outletClosed: true })
  assert.ok(Math.abs(mass(result) - initial) < 1e-5 * initial)
  assert.ok(result[4 * (8 * width + 18)] > .01)
})

test('Ritter dam break converges toward the dry-bed rarefaction profile', () => {
  function meanError(width: number) {
    const dx = 20 / width, t = 1
    const bed = new Float32Array(width)
    const state = createRiverState(bed,bed.map((_, i) => i < width / 2 ? 1 : 0))
    const result = march(state, width, t / width, { width, height: 1, dx, manning: 0, outletClosed: true })
    const c = Math.sqrt(9.81)
    let error = 0
    for (let i = 0; i < width; i++) {
      const speed = ((i + .5) * dx - 10) / t
      const exact = Math.min(1, Math.max(0, (2 * c - speed) / (3 * c))) ** 2
      error += Math.abs(result[i * 4] - exact)
    }
    return error / width
  }
  const coarse = meanError(128), fine = meanError(512)
  assert.ok(fine < .01 && fine < .6 * coarse, 'depth errors ' + coarse + ', ' + fine)
})

test('uniform stream is stationary under matched open boundaries, then Manning drag dissipates momentum', () => {
  const width = 7, height = 11, dt = 1 / 120
  const options = { width, height, inletStage: .5, inletSpeed: 2, manning: 0 }
  const state = createRiverState(new Float32Array(width * height),.5,{velocityZ:2})
  const steady = march(state.slice(), 40, dt, options)
  assert.deepEqual(steady, state)
  const n = .04
  const slowed = march(state, 1, dt, { ...options, manning: n })
  const expected = 1 / (1 + dt * 9.81 * n ** 2 / .5 ** (7 / 3))
  assert.ok(Math.abs(slowed[2] - expected) < 1e-7)
  assert.equal(slowed[0], .5)
})

test('prescribed boundary stages wet an empty reach from either end', () => {
  const width = 2, height = 8, dt = 1 / 120
  const state = createRiverState(new Float32Array(width * height),0)
  const result = march(state, 1, dt, { width, height, inletStage: 1, outletStage: .5 })
  assert.ok(result[2] > 0)
  assert.ok(result[result.length - 2] < 0)
  assert.equal(result[4 * width], 0)
})

test('rejects overlapping buffers, malformed grids and invalid parameters', () => {
  const state = new Float32Array(8)
  const grid = { width: 2, height: 1 }
  assert.throws(() => stepRiver(state, state, .01, grid), RangeError)
  assert.throws(() => stepRiver(state, state.slice(), .01), RangeError)
  assert.throws(() => stepRiver(state, state.slice(), -1, grid), RangeError)
  assert.throws(() => createRiverState(state,new Float32Array(7)), RangeError)
})

test('a fully dry bed returns a usable step and stays dry', () => {
  const width = 12, height = 9
  const bed = new Float32Array(width * height).fill(-1)
  const state = createRiverState(bed, -2)
  const options = { width, height, outletClosed: true }
  const dt = riverTimeStep(state, options)
  assert.ok(Number.isFinite(dt), `riverTimeStep returned ${dt} for a dry bed`)
  assert.ok(dt >= 1 / 120)
  const next = new Float32Array(state.length)
  stepRiver(state, next, dt, options)
  for (const value of next) assert.ok(Number.isFinite(value))
  assert.equal(mass(next), 0)
})
