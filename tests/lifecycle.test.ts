import { testRenderer as renderer, makeTestRenderer } from './frame-fixtures'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Scene } from 'three/webgpu'
import { uniform } from 'three/tsl'
import {createOcean, createInteractionField, createBasinField, createRiverState, createRiverField} from '../src/index.js'
import {createWaveBands} from '../src/spectral/bands'
import {createSurface} from '../src/surface'
import {createSpray} from '../src/spray'

function capture(){
  const calls:unknown[]=[]
  const renderer=makeTestRenderer(nodes=>{calls.push(nodes)})
  return {renderer,calls}
}

test('ocean presentation can seek without advancing the simulation clock',()=>{
  const {renderer,calls}=capture()
  const ocean=createOcean(new Scene(),{size:33})
  try{
    ocean.step(renderer,1/60)
    const height=ocean.sample(0,0).height
    ocean.update(renderer,8,{spray:false,foam:.8})
    assert.equal(ocean.time,1/60)
    assert.equal(ocean.simulation.time,1/60)
    assert.equal(calls.length,1)
    assert.notEqual(ocean.sample(0,0).height,height)
    assert.equal(ocean.spray.visible,false)
    assert.equal(ocean.foam.value,.8)
    assert.throws(()=>ocean.update(renderer,3,{foam:NaN}),/foam/)
    ocean.step(renderer,1/60)
    assert.equal(ocean.time,2/60)
  }finally{ocean.dispose()}
})

test('mixed band and whole-sea updates restore all bands when returning to the cached time',()=>{
  const {renderer,calls}=capture()
  const sea=createWaveBands({size:128})
  try{
    sea.update(renderer,1)
    sea.update(renderer,1)
    assert.equal(calls.length,1)
    sea.bands[1].update(renderer,2,{elapsed:1})
    sea.update(renderer,1)
    assert.equal(calls.length,3,'One band is still at t=2 when the whole ocean requests t=1')
  } finally {sea.dispose()}
})

test('direct spectral updates reject poisoned foam clocks before dispatch',()=>{
  const {renderer,calls}=capture()
  const sea=createWaveBands({size:128})
  try{
    for(const dt of [NaN,Infinity,-.5])assert.throws(()=>sea.bands[0].update(renderer,0,{elapsed:dt}),RangeError)
    assert.equal(calls.length,0)
  } finally {sea.dispose()}
})

test('invalid seeds cannot collapse silently to the same sea as seed zero',()=>{
  for(const seed of [NaN,Infinity,.25]){
    assert.throws(()=>createWaveBands({size:128,seed}).dispose(),RangeError)
  }
})

test('public child band and parent release texture only once',()=>{
  const sea=createWaveBands({size:128})
  let released=0
  sea.bands[0].shape.addEventListener('dispose',()=>released++)
  sea.bands[0].dispose()
  sea.dispose()
  assert.equal(released,1)
})

test('standalone surface dispose is idempotent',()=>{
  const field=createInteractionField({size:33})
  const surface=createSurface(field.field,uniform(0),{style:'reef',size:33})
  let events=0
  surface.water.material.addEventListener('dispose',()=>events++)
  surface.dispose()
  surface.dispose()
  field.dispose()
  assert.equal(events,1)
})

test('standalone spray refuses to regenerate after disposal',()=>{
  const spray=createSpray(uniform(0),{style:'storm',capacity:128})
  spray.dispose()
  assert.throws(()=>spray.splash(0,0),/disposed/)
})

test('dormant spray does not continue submitting expired instances',()=>{
  const {renderer}=capture()
  const ocean=createOcean(new Scene(),{size:33,sprayCapacity:128})
  try{
    ocean.splash(0,0)
    for(let j=0;j<60;j++)ocean.step(renderer,.05)
    assert.equal(ocean.spray.geometry.instanceCount,0,'Maximum lifetime is 1.4s, all particles expired by 3s')
  } finally {ocean.dispose()}
})

test('mock dispatch partition integrity with sub-frame steps, zero frames and stall caps',()=>{
  for(const fps of [24,30,60,90,120,144]){
    const {renderer,calls}=capture()
    const field=createInteractionField({size:33})
    const basin=createBasinField({columns:17,rows:17})
    const river=createRiverField(createRiverState(new Float32Array(16),.5),{width:4,height:4})
    try{
      for(let i=0;i<fps;i++)field.step(renderer,1/fps)
      field.step(renderer,0)
      assert.equal(calls.length,60)
      field.step(renderer,1)
      assert.equal(calls.length,63)
      calls.length=0
      for(let i=0;i<fps;i++)river.step(renderer,1/fps)
      river.step(renderer,0)
      assert.equal(calls.length,60)
      river.step(renderer,1)
      assert.equal(calls.length,63)
      calls.length=0
      for(let i=0;i<fps;i++)basin.step(renderer,1/fps)
      basin.step(renderer,0)
      assert.equal(basin.time,1)
      basin.step(renderer,1)
      assert.equal(basin.time,1.1)
    }finally{field.dispose();basin.dispose();river.dispose()}
  }
})

test('disposing one cascade rejects stale and new aggregate times and leaves siblings independently usable',()=>{
  const {renderer,calls}=capture()
  const sea=createWaveBands({size:128})
  try{
    sea.update(renderer,4)
    sea.bands[2].dispose()
    assert.throws(()=>sea.update(renderer,4),/band.*disposed/i)
    assert.throws(()=>sea.update(renderer,5),/band.*disposed/i)
    assert.throws(()=>sea.bands[2].update(renderer,5,{elapsed:.1}),/band.*disposed/i)
    assert.equal(calls.length,1)
    sea.bands[0].update(renderer,5,{elapsed:.1})
    assert.equal(calls.length,2)
  } finally {sea.dispose()}
})

test('safe seeds wrap as uint32 before adding each cascade offset',()=>{
  const first=createWaveBands({size:128,seed:Number.MAX_SAFE_INTEGER})
  const second=createWaveBands({size:128,seed:-1})
  try{
    for(const i of [0,1,2]){
      const a=first.bands[i].spectrum.coefficients,b=second.bands[i].spectrum.coefficients
      assert.ok(a.every((v,j)=>v===b[j]),'Mismatch in cascade '+i)
    }
  } finally {first.dispose();second.dispose()}
})

test('a second renderer at the same time must initialize its own textures',()=>{
  const a=capture(),b=capture()
  const sea=createWaveBands({size:128})
  try{
    sea.update(a.renderer,1)
    sea.update(b.renderer,1)
    sea.update(b.renderer,1)
    assert.equal(a.calls.length,1)
    assert.equal(b.calls.length,1)
  } finally {sea.dispose()}
})

test('a throwing submission invalidates the previous frame cache',()=>{
  const {renderer,calls}=capture()
  const sea=createWaveBands({size:128})
  try{
    sea.update(renderer,1)
    const compute=renderer.compute
    renderer.compute=()=>{throw Error('submit failed')}
    assert.throws(()=>sea.update(renderer,2),/submit failed/)
    renderer.compute=compute
    sea.update(renderer,1)
    assert.equal(calls.length,2)
  } finally {sea.dispose()}
})

test('failed validation leaves valid cache intact',()=>{
  const {renderer,calls}=capture()
  const sea=createWaveBands({size:128})
  try{
    sea.update(renderer,1)
    assert.throws(()=>sea.bands[0].update(renderer,NaN,{elapsed:.5}),RangeError)
    assert.throws(()=>sea.bands[1].update(renderer,1,{elapsed:-.5}),RangeError)
    assert.throws(()=>sea.update(renderer,NaN),RangeError)
    sea.update(renderer,1)
    assert.equal(calls.length,1)
  } finally {sea.dispose()}
})

test('expired spray restarts at the first visible slot',()=>{
  const clock=uniform(0),spray=createSpray(clock,{style:'reef',capacity:1024})
  try{
    spray.splash(0,0)
    clock.value=1.75
    spray.step(renderer,.05,{boat:null})
    spray.splash(1.5,1)
    const geometry=spray.mesh.geometry
    assert.equal(geometry.instanceCount,640)
    assert.equal(geometry.getAttribute('birth').getW(0),1.75)
  } finally {spray.dispose()}
})
