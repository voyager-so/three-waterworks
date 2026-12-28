import test from 'node:test'
import assert from 'node:assert/strict'
import type { WebGPURenderer } from 'three/webgpu'
import { createInteractionField } from '../src/interaction'

function recorder() {
  const dispatched: string[][] = []
  const renderer = {
    compute(passes: {name: string}[]) { dispatched.push(passes.map(pass => pass.name)) },
  } as unknown as WebGPURenderer
  return {renderer, dispatched}
}

test('interaction layout and fixed timestep are independent of render cadence', () => {
  const sim = createInteractionField()
  assert.equal(sim.field.count, 256*256)
  assert.equal(sim.field.itemSize, 4)
  const {renderer, dispatched} = recorder()
  sim.step(renderer,1/120)
  assert.equal(dispatched.length, 0)
  sim.step(renderer,1/120)
  assert.deepEqual(dispatched, [['Water momentum', 'Water continuity']])
  for (let i=0; i<29; i++) sim.step(renderer,1/30)
  sim.step(renderer,1/60)
  assert.equal(dispatched.length, 60)
  sim.step(renderer,8)
  assert.equal(dispatched.length, 63)
  sim.dispose()
})

test('high-resolution grids subdivide steps to stay under CFL limits', () => {
  const {renderer, dispatched} = recorder()
  const sim = createInteractionField({size:801})
  sim.step(renderer,1/60)
  assert.equal(dispatched.length, 2)
  sim.dispose()
})

test('reject invalid sizes and inputs before sending them to the GPU', () => {
  for (const n of [31, 1025, 128.2, NaN]) assert.throws(() => createInteractionField({size:n}), RangeError)
  const sim = createInteractionField({size:65})
  const {renderer, dispatched} = recorder()
  assert.throws(() => sim.step(renderer,-1), RangeError)
  assert.throws(() => sim.step(renderer,NaN), RangeError)
  assert.throws(() => sim.step(renderer,1/60,{boat:{x:0,z:0,vx:0,vz:Infinity}}), RangeError)
  assert.throws(() => sim.setRocks([{x:0,z:0,radius:0}]), RangeError)
  assert.throws(() => sim.splash(1,1,NaN), RangeError)
  assert.equal(dispatched.length, 0)
  sim.dispose()
})

test('disposal releases the public buffer once and prevents stale work', () => {
  const sim = createInteractionField({size:64})
  let calls = 0
  sim.field.addEventListener('dispose', () => { calls++ })
  sim.dispose()
  sim.dispose()
  assert.equal(calls, 1)
  assert.throws(() => sim.step(recorder().renderer,1/60), /disposed/)
  assert.throws(() => sim.splash(1,1), /disposed/)
  assert.throws(() => sim.setRocks([]), /disposed/)
})

test('plunge line validates dimensions, finite values and lifecycle',()=>{
  const patch=createInteractionField({size:65,style:'reef',swellScale:0})
  patch.setInflow(0,1,5,1.5)
  patch.setInflow(0,0,5,0)
  assert.throws(()=>patch.setInflow(0,NaN,5,1))
  assert.throws(()=>patch.setInflow(0,0,-5,1))
  assert.throws(()=>patch.setInflow(0,0,5,3))
  patch.dispose()
  assert.throws(()=>patch.setInflow(0,1,5,1.5))
  assert.throws(()=>createInteractionField({size:65,style:'reef',swellScale:-1}))
})

test('wake footprint enforces scale limits and lifetime',()=>{
  const field=createInteractionField({size:33})
  field.setHullScale(2.7)
  for(const n of [0,.24,6,NaN])assert.throws(()=>field.setHullScale(n),RangeError)
  field.dispose()
  assert.throws(()=>field.setHullScale(1),/disposed/)
})
