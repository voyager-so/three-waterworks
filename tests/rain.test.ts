import { testRenderer as renderer } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene } from 'three/webgpu'
import { vec4 } from 'three/tsl'
import { createRain } from '../src/rain'

test('deterministic seeds, no extra instance uploads when scrubbing or changing rate',()=>{
  const rain=createRain({capacity:200,intensity:.5})
  const twin=createRain({capacity:200})
  const geo=rain.mesh.geometry
  const seed=geo.getAttribute('rainSeed')
  assert.deepEqual(seed.array,twin.mesh.geometry.getAttribute('rainSeed').array)
  assert.equal(geo.instanceCount,100)
  const slopes=rain.surface(vec4(0))
  assert.ok(slopes.isNode)
  rain.update(renderer,13)
  rain.update(renderer,6.2)
  assert.equal(rain.flash.value,0)
  rain.setLightning(true)
  assert.equal(rain.flash.value,.5)
  rain.setIntensity(.25)
  assert.equal(geo.instanceCount,50)
  assert.equal(rain.wetness.value,.5)
  assert.equal(rain.flash.value,.25)
  rain.update(renderer,11)
  assert.ok(rain.flash.value<1e-7)
  rain.update(renderer,6.2)
  assert.equal(rain.flash.value,.25)
  rain.setLightning(false)
  assert.equal(rain.flash.value,0)
  rain.setIntensity(1)
  assert.equal(geo.instanceCount,200)
  rain.setIntensity(0)
  assert.equal(geo.instanceCount,0)
  assert.equal(rain.wetness.value,0)
  assert.equal(geo.getAttribute('rainSeed'),seed)
  if('version' in seed)assert.equal(seed.version,0)
  twin.dispose()
  rain.dispose()
})

test('bad options and input rejected before changing rain state',()=>{
  for(const capacity of [-1,0,.1,Infinity,NaN,1048577])assert.throws(()=>createRain({capacity}),RangeError)
  assert.throws(()=>createRain({wind:[Infinity,0]}),RangeError)
  const rain=createRain({capacity:9,intensity:1,lightning:true})
  rain.update(renderer,6.2)
  for(const intensity of [NaN,-.1,Infinity,1.01]){
    assert.throws(()=>createRain({intensity}),RangeError)
    assert.throws(()=>rain.setIntensity(intensity),RangeError)
  }
  assert.throws(()=>rain.update(renderer,NaN),RangeError)
  assert.equal(rain.mesh.geometry.instanceCount,9)
  assert.equal(rain.flash.value,1)
  rain.dispose()
})

test('detaches mesh and releases GPU resources once',()=>{
  const rain=createRain({capacity:1})
  const scene=new Scene()
  scene.add(rain.mesh)
  let disposed=0
  rain.mesh.material.addEventListener('dispose',()=>disposed++)
  rain.mesh.geometry.addEventListener('dispose',()=>disposed++)
  rain.dispose()
  rain.dispose()
  assert.equal(disposed,2)
  assert.equal(scene.children.length,0)
})
