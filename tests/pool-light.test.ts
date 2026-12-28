import assert from 'node:assert/strict'
import { test } from 'node:test'
import { StorageBufferAttribute, type WebGPURenderer, type ComputeNode } from 'three/webgpu'
import { createPoolLight } from '../demo/pool-light'

test('pool projector validates field dimensions and component types',()=>{
  for(const field of [new StorageBufferAttribute(257*257,4),
    new StorageBufferAttribute(257*385,3),
    new StorageBufferAttribute(new Uint32Array(257*385*4),4)]){
    assert.throws(()=>createPoolLight(field),RangeError)
    field.dispose()
  }
})

test('pool projector borrows its grid and releases its dispatches once',()=>{
  const field=new StorageBufferAttribute(257*385,4)
  let fieldDisposals=0,dispatchDisposals=0
  field.addEventListener('dispose',()=>fieldDisposals++)
  const light=createPoolLight(field)
  const calls:ComputeNode[][]=[]
  const renderer={compute(nodes:ComputeNode[]){calls.push(nodes)}} as unknown as WebGPURenderer
  assert.throws(()=>light.update(renderer,Infinity),RangeError)
  light.update(renderer,1)
  light.update(renderer,1)
  assert.equal(calls.length,2)
  assert.equal(calls[0],calls[1])
  for(const node of calls[0])node.addEventListener('dispose',()=>dispatchDisposals++)
  light.dispose()
  light.dispose()
  assert.equal(dispatchDisposals,2)
  assert.equal(fieldDisposals,0)
  assert.throws(()=>light.update(renderer,0),/disposed/)
  field.dispose()
})
