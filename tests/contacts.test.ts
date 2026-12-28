import test from 'node:test'
import assert from 'node:assert/strict'
import {createContactMap} from '../src/contacts.js'

const square=[{x:-.5,z:-.5},{x:.5,z:-.5},{x:.5,z:.5},{x:-.5,z:.5}]
test('the contact texture integrates coverage, accepts both windings and clips to the patch',()=>{
  const contacts=createContactMap({size:64})
  const pixels=contacts.map.image.data as Uint8Array
  contacts.stamp(square)
  const expected=pixels.slice()
  assert.equal(pixels.reduce((a,b)=>a+b,0),4*64)
  assert.equal(pixels[32*64+32],64)
  contacts.stamp(square)
  assert.deepEqual(pixels,expected)
  contacts.clear()
  contacts.stamp([...square].reverse())
  assert.deepEqual(pixels,expected)
  contacts.clear()
  contacts.stamp(square.map(p=>({x:p.x+32,z:p.z-32})))
  assert.equal(pixels[63],64)
  assert.equal(pixels.reduce((a,b)=>a+b,0),64)
  contacts.dispose()
})

test('contact maps upload after batching, reject invalid outlines and free the texture once',()=>{
  const contacts=createContactMap()
  let disposed=0
  contacts.map.addEventListener('dispose',()=>disposed++)
  const initial=contacts.map.version
  contacts.stamp(square)
  assert.throws(()=>contacts.stamp([]))
  assert.throws(()=>contacts.stamp([...square,{x:Infinity,z:0}]))
  assert.equal(contacts.map.version,initial)
  contacts.upload()
  assert.equal(contacts.map.version,initial+1)
  contacts.dispose()
  contacts.dispose()
  assert.equal(disposed,1)
  assert.throws(contacts.upload)
  assert.throws(()=>createContactMap({size:10}))
})
