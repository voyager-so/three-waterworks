import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Mesh, Scene } from 'three/webgpu'
import { float } from 'three/tsl'
import { createParticles } from '../demo/particles'

test('dive particles borrow caustics, respect the spray toggle and release both layers', () => {
  const scene = new Scene()
  let queries = 0, disposed = 0
  const effects = createParticles(scene, { sample: () => { queries++; return float(1) } })
  assert.equal(queries, 2)
  assert.equal(scene.children.length, 2)
  for (const layer of scene.children) {
    assert.ok(layer instanceof Mesh)
    assert.equal(layer.material.depthWrite, false)
    assert.equal(layer.material.depthTest, true)
    layer.geometry.addEventListener('dispose', () => disposed++)
    layer.material.addEventListener('dispose', () => disposed++)
  }
  effects.update(5, false)
  assert.ok(scene.children.every(layer => !layer.visible))
  effects.update(0)
  assert.ok(scene.children.every(layer => layer.visible))
  assert.throws(() => effects.update(NaN), RangeError)
  effects.dispose()
  effects.dispose()
  assert.equal(disposed, 4)
  assert.equal(scene.children.length, 0)
  assert.throws(() => effects.update(0), /disposed/)
})
