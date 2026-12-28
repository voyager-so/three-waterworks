import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { WebGPURenderer } from 'three/webgpu'
import { createRiverField } from '../src/river-field'
import { createRiverState } from '../src/river-solver'

test('river buffers own their data and dispatch in fixed pairs',()=>{
  const start=createRiverState(new Float32Array(24),.5)
  const field=createRiverField(start,{width:4,height:6})
  start.fill(0)
  assert.equal(field.state.array[0],.5)
  assert.deepEqual(Array.from(field.foam.array.slice(0,4)),[0,-.375,-.625,0])
  let calls=0
  const renderer={compute(passes:unknown[]){assert.equal(passes.length,2);calls++}} as unknown as WebGPURenderer
  field.step(renderer,1/120)
  assert.equal(calls,0)
  field.step(renderer,1/120)
  assert.equal(calls,1)
  field.step(renderer,2)
  assert.equal(calls,4)
  assert.throws(()=>field.step(renderer,-1),RangeError)
  assert.throws(()=>field.setInlet(1,200),RangeError)
  assert.throws(()=>field.splash(0,NaN),RangeError)
  field.dispose()
  field.dispose()
  assert.throws(()=>field.step(renderer,0),/disposed/)
  assert.throws(()=>field.setInlet(1,0),/disposed/)
})

test('river rejects invalid initial state and excessive characteristic speeds',()=>{
  const options={width:1,height:1}
  for(const data of [[1,2,3],[1,2,3,NaN],[-.1,0,0,0],[1,50,0,0]]){
    assert.throws(()=>createRiverField(Float32Array.from(data),options),RangeError)
  }
})

test('constructor accounts for both directions of a prescribed inlet wave',()=>{
  assert.throws(()=>createRiverField(new Float32Array(4),{
    width:1,height:1,dx:.05,inletStage:2,inletSpeed:0,
  }),/unstable/)
})
