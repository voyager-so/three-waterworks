import { test } from 'node:test'
import assert from 'node:assert/strict'
import { StorageBufferAttribute, Vector3, type ComputeNode, type WebGPURenderer } from 'three/webgpu'
import { vec3 } from 'three/tsl'
import { createParticleCaustics, type ParticleCausticsOptions } from '../src/particles/caustics'

const deck:ParticleCausticsOptions={spacing:.11,min:[-4,.5,-1.1],max:[4,3.5,1.1]}
test('photon inputs reject malformed attributes, bounds and sun vectors',()=>{
  assert.throws(()=>createParticleCaustics(new StorageBufferAttribute(2,3),deck))
  assert.throws(()=>createParticleCaustics(new StorageBufferAttribute(new Uint32Array(12),4),deck))
  const p=new StorageBufferAttribute(2,4)
  for(const spacing of [0,-1,Infinity,NaN])assert.throws(()=>createParticleCaustics(p,{...deck,spacing}))
  assert.throws(()=>createParticleCaustics(p,{...deck,max:deck.min}))
  assert.throws(()=>createParticleCaustics(p,{...deck,min:[NaN,0,0]}))
  const c=createParticleCaustics(p,deck)
  const renderer={hasInitialized:()=>true} as unknown as WebGPURenderer
  assert.throws(()=>c.update(renderer,0,{direction:new Vector3()}),RangeError)
  assert.throws(()=>c.update(renderer,0,{direction:new Vector3(0,Infinity,0)}),RangeError)
  renderer.hasInitialized=()=>false
  assert.throws(()=>c.update(renderer,0,{direction:new Vector3(0,1,0)}),/Initialize/)
  c.dispose()
})

test('floor projector batches reusable work, borrows particles and skips night lighting',()=>{
  const p=new StorageBufferAttribute(28512,4)
  let external=0,disposed=0
  p.addEventListener('dispose',()=>external++)
  const c=createParticleCaustics(p,deck)
  const calls:ComputeNode[][]=[]
  const renderer={hasInitialized:()=>true,compute:(passes:ComputeNode[])=>calls.push(passes)} as unknown as WebGPURenderer
  const sun=new Vector3(.24,.9,-.30)
  c.sample(vec3(0,.5,0))
  c.update(renderer,0,{direction:new Vector3(0,-1,0)})
  c.update(renderer,0,{direction:sun})
  c.update(renderer,0,{direction:new Vector3(.3,.95,-.1)})
  assert.deepEqual(sun.toArray(),[.24,.9,-.30])
  assert.equal(calls.length,2)
  assert.equal(calls[0],calls[1])
  assert.equal(calls[0].length,6)
  assert.equal(calls[0][0].count,28512)
  assert.equal(calls[0][1].count,256*136)
  for(const pass of calls[0])pass.addEventListener('dispose',()=>disposed++)
  c.dispose()
  c.dispose()
  assert.equal(disposed,6)
  assert.equal(external,0)
  assert.throws(()=>c.sample(vec3(0,.5,0)),/disposed/)
  assert.throws(()=>c.update(renderer,0,{direction:sun}),/disposed/)
})
