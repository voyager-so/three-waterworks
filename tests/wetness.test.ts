import test from 'node:test'
import assert from 'node:assert/strict'
import { StorageBufferAttribute, type ComputeNode, type WebGPURenderer } from 'three/webgpu'
import { createWetness } from '../src/wetness'

test('the bed retains one wetness scalar per cell and borrows the water grid',()=>{
  const state=new StorageBufferAttribute(128*256,4)
  const film=createWetness(state)
  assert.equal(film.wetness.count,state.count)
  assert.equal(film.wetness.itemSize,1)
  assert.equal(film.wetness.array.byteLength,128*256*4)
  assert.ok(film.wetness.array.every(x=>x===0))
  const calls:ComputeNode[]=[]
  const renderer={hasInitialized:()=>true,compute(p:ComputeNode){calls.push(p)}} as unknown as WebGPURenderer
  for(const dt of [0,.01,1/60,10])film.step(renderer,dt)
  assert.equal(calls.length,4)
  assert.ok(calls.every(p=>p===calls[0]&&p.count===state.count))
  let released=0,borrowed=0
  for(const obj of [film.wetness,calls[0]])obj.addEventListener('dispose',()=>released++)
  state.addEventListener('dispose',()=>borrowed++)
  film.dispose();film.dispose()
  assert.equal(released,2)
  assert.equal(borrowed,0)
  assert.throws(()=>film.step(renderer,0),/disposed/)
  assert.equal(calls.length,4)
  state.dispose()
})

test('reject invalid states, times and device changes before compute',()=>{
  for(const bad of [
    new StorageBufferAttribute(11,1),new StorageBufferAttribute(0,4),
    new StorageBufferAttribute(new Uint32Array(16),4),
  ]){
    assert.throws(()=>createWetness(bad),RangeError)
    bad.dispose()
  }
  const state=new StorageBufferAttribute(7,4)
  for(const drySeconds of [0,-1,NaN,Infinity])assert.throws(()=>createWetness(state,{drySeconds}),RangeError)
  let calls=0
  const renderer={hasInitialized:()=>true,compute(){calls++}} as unknown as WebGPURenderer
  const film=createWetness(state,{drySeconds:2})
  for(const dt of [NaN,-1,Infinity])assert.throws(()=>film.step(renderer,dt),RangeError)
  assert.throws(()=>film.step({hasInitialized:()=>false} as WebGPURenderer,0),/Initialize/)
  film.step(renderer,0)
  assert.throws(()=>film.step({...renderer} as WebGPURenderer,1),/another renderer/)
  assert.equal(calls,1)
  film.dispose();state.dispose()
})
