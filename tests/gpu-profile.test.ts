import { test } from 'node:test'
import assert from 'node:assert/strict'
import { InspectorBase, PerspectiveCamera, Scene, Object3D, type WebGPURenderer } from 'three/webgpu'
import { profileGPU, profileOceanLayers } from '../demo/gpu-profile'

function mock(available = true) {
  let active = 0, elapsed = 0
  const initial = new InspectorBase()
  const renderer = {
    frameAutoUpdate: true,
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    domElement: { width: 10, height: 10 },
    hasFeature: () => available,
    impl: initial,
    get inspector() { return this.impl },
    set inspector(value: InspectorBase) {
      this.impl = value
      value.setRenderer(this as unknown as WebGPURenderer)
    },
    backend: {
      beginTimer() { active++; return elapsed },
      endTimer(start: number) {
        active--
        return Promise.resolve({ start, end: elapsed, delta: elapsed - start })
      },
    },
    render(scene: Scene) { elapsed += 1 + scene.children.filter(child => child.visible).length },
  }
  return {
    initial, renderer: renderer as unknown as WebGPURenderer,
    pending: () => active, tick: () => elapsed++,
  }
}

test('no feature means no submissions and no artificial zero samples', async () => {
  const { renderer } = mock(false)
  assert.deepEqual(await profileGPU(renderer, () => assert.fail('unexpected frame')), { supported: false })
})

test('groups repeated compute timings and restores the original inspector', async () => {
  const { initial, renderer, pending, tick } = mock()
  const draw = () => {
    for (let i = 0; i < 6; i++) {
      renderer.inspector.beginCompute('x', [{ name: 'rows' }, { name: 'columns' }] as never)
      tick()
      renderer.inspector.finishCompute('x')
    }
  }
  const result = await profileGPU(renderer, draw, { frames: 3, warmup: 1 })
  assert.ok(result.supported)
  assert.deepEqual(result.timings['compute / rows + columns'].calls, [6, 6, 6])
  assert.equal(result.timings.frame.p50, 6)
  assert.equal(renderer.inspector, initial)
  assert.equal(pending(), 0)
})

test('submission errors unwind open GPU timers', async () => {
  const { initial, renderer, pending } = mock()
  await assert.rejects(profileGPU(renderer, () => {
    renderer.inspector.beginCompute('x', { name: 'example' } as never)
    throw Error('bad pass')
  }, { frames: 1, warmup: 0 }), /bad pass/)
  assert.equal(renderer.inspector, initial)
  assert.equal(pending(), 0)
})

test('paired render replays preserve initially hidden spray', async () => {
  const { renderer, pending } = mock()
  const scene = new Scene()
  for (const name of ['Marine atmosphere', 'Spectral ocean', 'Bow mist', 'Crest droplets']) {
    const object = new Object3D()
    object.name = name
    object.visible = name !== 'Bow mist'
    scene.add(object)
  }
  const result = await profileOceanLayers(renderer, scene, new PerspectiveCamera(), { frames: 2, warmup: 1 })
  assert.ok(result.supported)
  assert.equal(result.deltas.atmosphere.mean, 1)
  assert.equal(result.deltas.particles.mean, 1)
  assert.equal(result.deltas.waterAndReflectedSky.mean, 1)
  assert.deepEqual(scene.children.map(item => item.visible), [true, true, false, true])
  assert.equal(pending(), 0)
})
