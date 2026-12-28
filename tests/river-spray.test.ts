import { testRenderer as renderer, testCamera as camera } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene, StorageBufferAttribute } from 'three/webgpu'
import { createRiverSpray } from '../src/river-spray'

test('river spray borrows the compute buffers, toggles independently and disposes its draw', () => {
  const scene = new Scene()
  const state = new StorageBufferAttribute(128 * 256, 4)
  const foam = new StorageBufferAttribute(128 * 256, 4)
  const wrongGrid = new StorageBufferAttribute(64 * 64, 4)
  assert.throws(() => createRiverSpray(scene,{state,foam:wrongGrid}), RangeError)
  assert.equal(scene.children.length, 0)
  let released = 0
  for (const buffer of [state, foam]) buffer.addEventListener('dispose', () => released++)
  const spray = createRiverSpray(scene,{state,foam})
  assert.equal(scene.children.length, 1)
  spray.update(renderer,10,{enabled:false})
  assert.equal(scene.children[0].visible, false)
  spray.update(renderer,0)
  assert.equal(scene.children[0].visible, true)
  assert.throws(() => spray.update(renderer,NaN), RangeError)
  spray.dispose()
  spray.dispose()
  assert.throws(() => spray.update(renderer,0), /disposed/)
  assert.equal(scene.children.length, 0)
  assert.equal(released, 0)
  for (const buffer of [state, foam, wrongGrid]) buffer.dispose()
})

test('spray starts as a direct draw, pairs clear and compact, and releases owned passes exactly once',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(128*256,4)
  const foam=new StorageBufferAttribute(128*256,4)
  const spray=createRiverSpray(scene,{state,foam})
  const geometry=(scene.children[0] as import('three/webgpu').Mesh).geometry
  const indirect=geometry.indirect!
  assert.deepEqual(Array.from(indirect.array),[6,3*128*256,0,0,0])
  const batches:import('three/webgpu').ComputeNode[][]=[]
  const renderer={compute(nodes:import('three/webgpu').ComputeNode[]){batches.push(nodes)}} as unknown as import('three/webgpu').WebGPURenderer
  spray.update(renderer,.2)
  assert.equal(batches.length,0)
  spray.prepare(renderer,camera)
  spray.update(renderer,.23)
  spray.prepare(renderer,camera)
  assert.equal(batches.length,2)
  const [clear,compact]=batches[0]
  assert.equal(clear.count,1)
  assert.equal(compact.count,128*256)
  assert.equal(batches[1][0],clear)
  assert.equal(batches[1][1],compact)
  let released=0
  for(const pass of [clear,compact])pass.addEventListener('dispose',()=>released++)
  indirect.addEventListener('dispose',()=>released++)
  spray.dispose()
  spray.dispose()
  assert.equal(released,3)
  assert.throws(()=>spray.prepare(renderer,camera),/disposed/)
  assert.equal(batches.length,2)
  state.dispose();foam.dispose()
})
