import { makeTestRenderer } from './frame-fixtures'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Scene} from 'three/webgpu'
import {WakeSlots} from '../src/fleet.js'
import {createOcean,createInteractionField} from '../src/index.js'

const hull=(x:number)=>({x,z:1,vx:8,vz:.5})
test('sweep normal motion without connecting gaps and teleports',()=>{
  const slots=new WakeSlots(3)
  const poses=[hull(1),hull(2),null]
  slots.finish(poses)
  poses[0]!.x=3
  slots.sample([hull(3),hull(12),hull(2)],.5)
  assert.deepEqual(slots.uniforms.map(s=>s.value.x),[2,12,2])
  slots.finish([null,hull(12),hull(2)])
  slots.sample([hull(4),null,hull(4)],.5)
  assert.deepEqual(slots.uniforms.map(s=>s.value.toArray()),[[4,1,8,.5],[0,0,0,0],[3,1,8,.5]])
})

test('invalid wakes fail before advancing time, touching spray or submitting commands',()=>{
  let calls=0,ripples=0
  const renderer=makeTestRenderer(passes=>{
    calls++
    if(Array.isArray(passes))ripples+=passes.filter(p=>p.name==='Ripple evolution').length
  })
  for(const hullCapacity of [0,1.2,9,NaN]){
    assert.throws(()=>createInteractionField({hullCapacity,size:129,style:'reef',swellScale:1}),RangeError)
  }
  const scene=new Scene()
  const ocean=createOcean(scene,{hullCapacity:3})
  try {
    assert.throws(()=>ocean.step(renderer,.01,{boat:[hull(1),hull(NaN)]}),RangeError)
    assert.throws(()=>ocean.step(renderer,.01,{boat:[null,null,null,hull(1)]}),RangeError)
    assert.equal(ocean.time,0)
    assert.equal(calls,0)
    ocean.step(renderer,1/60,{boat:[hull(2),null,hull(-2)]})
    // One interaction dispatch and one batch for both default FFT tiles.
    assert.equal(calls,2)
    assert.equal(ripples,2)
    assert.ok(ocean.spray.geometry.instanceCount>0)
    assert.equal(ocean.hulls.length,3)
    assert.deepEqual(ocean.hulls.map(h=>h.value.x),[2,0,-2])
    ocean.step(renderer,1/60,{boat:hull(3)})
    assert.deepEqual(ocean.hulls.map(h=>h.value.x),[3,0,0])
  } finally {ocean.dispose()}
  assert.equal(scene.children.length,0)
})

test('sweep bow contact independently on each side and reset across a jump',()=>{
  const slots=new WakeSlots(1)
  slots.finish({...hull(1),bowLoad:[1,0]})
  slots.sample({...hull(2),bowLoad:[0,1]},.25)
  assert.deepEqual(slots.loads[0].value.toArray(),[.25,.75])
  slots.sample(hull(18),.5)
  assert.deepEqual(slots.loads[0].value.toArray(),[1,1])
  for(const value of [NaN,-.01,1.1])assert.throws(()=>slots.validate({...hull(2),bowLoad:[value,0]}),RangeError)
})
