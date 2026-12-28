import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WebGPURenderer } from 'three/webgpu'
import { positionWorld } from 'three/tsl'
import { createInteractionField } from '../src/interaction'
import { createCaustics } from '../src/caustics'

test('caustics schedule both passes, support seeks and borrow the interaction field', () => {
  const water = createInteractionField({size:257,style:'reef'})
  const caustics = createCaustics(water)
  let calls = 0, releases = 0
  const renderer = {
    compute(passes: unknown[]) {
      assert.equal(passes.length, 2)
      calls++
    },
  } as unknown as WebGPURenderer
  water.field.addEventListener('dispose', () => releases++)
  assert.ok(caustics.sample(positionWorld).isNode)
  assert.throws(() => caustics.update(renderer, NaN), RangeError)
  caustics.update(renderer, 3)
  caustics.update(renderer, 0)
  assert.equal(calls, 2)
  caustics.dispose()
  caustics.dispose()
  assert.throws(() => caustics.update(renderer, 1), /disposed/)
  assert.equal(releases, 0)
  water.splash(0, 0)
  water.dispose()
  assert.equal(releases, 1)
})
