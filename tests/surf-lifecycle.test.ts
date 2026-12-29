import { makeTestRenderer, testRenderer as renderer } from './frame-fixtures'
import { Scene, Group } from 'three/webgpu'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOcean, createSurf, sampleWaves } from '../src'

test('surf scrub is independent of incremental time and releases its own objects',()=>{
  const scene=new Scene()
  const sentinel=new Group()
  scene.add(sentinel)
  const surf=createSurf(scene)
  const count=scene.children.length
  assert.ok(count>1)
  for(const t of [0,.72,-.22,240,2,0])surf.update(renderer,t,{spray:true,foam:.4})
  assert.equal(scene.children.length,count)
  assert.throws(()=>surf.update(renderer,NaN),RangeError)
  surf.dispose()
  surf.dispose()
  assert.deepEqual(scene.children,[sentinel])
  assert.throws(()=>surf.update(renderer,0),/disposed/)
})

test('the shelf blends below the translucent toe at high and ultra quality',()=>{
  for(const quality of ['low','medium','high','ultra'] as const){
    const scene=new Scene(),surf=createSurf(scene,{quality})
    const trail=scene.getObjectByName('Trailing foam')
    if(quality==='low'||quality==='medium')assert.equal(trail,undefined)
    else assert.ok(trail&&trail.renderOrder>-1000&&trail.renderOrder<surf.mesh.renderOrder)
    surf.dispose()
    assert.equal(scene.children.length,0)
  }
})

test('coupling the shoreline adds one pool pass and preserves the background water clock',()=>{
  const scene=new Scene(),surf=createSurf(scene)
  let calls=0
  const device=makeTestRenderer(()=>{calls++})
  surf.update(device,0)
  const independent=calls
  const ocean=createOcean(scene,{style:'reef',shoreline:surf.shoreline})
  for(const t of [.85,1.24,.85]){
    calls=0
    surf.update(device,t,{spray:false,swellTime:0})
    assert.equal(calls,independent+1)
    assert.equal(ocean.time,0)
    assert.equal(ocean.elevation(0,1.25),sampleWaves(0,1.25,0,'reef')*.5)
  }
  ocean.dispose()
  surf.dispose()
  assert.equal(scene.children.length,0)
})
