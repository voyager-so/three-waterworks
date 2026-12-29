import { testCamera as camera } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene, StorageBufferAttribute, Data3DTexture, type ComputeNode, type Mesh, type WebGPURenderer } from 'three/webgpu'
import { float } from 'three/tsl'
import { createFloodSpray } from '../src/flood-spray.js'

test('flood histories follow river time, reset on rewind and skip disabled or paused updates',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(32,4),foam=new StorageBufferAttribute(32,4)
  let freed=0,borrowed=0,shade=0
  for(const b of [state,foam])b.addEventListener('dispose',()=>borrowed++)
  assert.throws(()=>createFloodSpray(scene,{state,foam},{width:8,height:5}),RangeError)
  const spray=createFloodSpray(scene,{state,foam},{width:8,height:4,dx:.125,sunAt:()=>{shade++;return float(.3)}})
  const mesh=scene.children[0] as Mesh
  assert.equal(shade,1)
  assert.ok(!mesh.visible)
  const draw=mesh.geometry.indirect!
  assert.deepEqual(Array.from(draw.array),[6,0,0,0,0])
  draw.addEventListener('dispose',()=>freed++)
  mesh.geometry.addEventListener('dispose',()=>freed++)
  const batches:ComputeNode[][]=[]
  const renderer={compute(nodes:ComputeNode[]){batches.push(nodes)}} as unknown as WebGPURenderer
  assert.throws(()=>spray.update(renderer,NaN),RangeError)
  assert.throws(()=>spray.update(renderer,-1),RangeError)
  for(const t of [0,.1,.1,.2]){
    spray.update(renderer,t)
    spray.prepare(renderer,camera)
    assert.ok(mesh.visible)
  }
  assert.equal(batches.length,3)
  spray.update(renderer,.2,{enabled:false})
  spray.prepare(renderer,camera)
  assert.ok(!mesh.visible)
  spray.update(renderer,.2)
  spray.prepare(renderer,camera)
  spray.update(renderer,.15)
  spray.prepare(renderer,camera)
  assert.equal(batches.length,5)
  assert.deepEqual(batches[0].map(n=>n.count),[1,32])
  for(const pass of batches[0])pass.addEventListener('dispose',()=>freed++)
  spray.dispose()
  spray.dispose()
  assert.equal(freed,4)
  assert.equal(scene.children.length,0)
  assert.equal(borrowed,0)
  assert.throws(()=>spray.prepare(renderer,camera),/disposed/)
  assert.throws(()=>spray.update(renderer,1),/disposed/)
  state.dispose()
  foam.dispose()
})

test('sediment bursts share the latched flood draw and skip duplicate frames',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(16,4),foam=new StorageBufferAttribute(16,4)
  const spray=createFloodSpray(scene,{state,foam},{width:4,height:4,sediment:true})
  const volumes=new Set<Data3DTexture>()
  for(const node of [spray.mesh.material.colorNode,spray.mesh.material.opacityNode]){
    node!.traverse(part=>{
      if('value' in part&&part.value instanceof Data3DTexture)volumes.add(part.value)
    })
    assert.equal(volumes.size,1)
  }
  let released=0
  for(const volume of volumes)volume.addEventListener('dispose',()=>released++)
  const pane=spray.mesh.geometry
  const positions=spray.mesh.material.positionNode
  assert.ok(positions)
  assert.equal(pane.instanceCount,16*8)
  let batches=0
  const renderer={compute(nodes:ComputeNode[]){
    assert.deepEqual(nodes.map(n=>n.count),[1,16])
    batches++
  }} as unknown as WebGPURenderer
  for(const t of [1,1,2,0]){
    spray.update(renderer,t)
    spray.prepare(renderer,camera)
    assert.equal(scene.children.length,1)
    assert.equal(spray.mesh.geometry,pane)
    assert.equal(spray.mesh.material.positionNode,positions)
    assert.ok(spray.mesh.visible)
  }
  assert.equal(batches,3)
  spray.dispose()
  assert.equal(released,1)
  state.dispose()
  foam.dispose()
  assert.equal(scene.children.length,0)
})
