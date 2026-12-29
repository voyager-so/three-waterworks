import { testRenderer as renderer } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene } from 'three/webgpu'
import { createBluewater, createInteractionField } from '../src'
import { createRotorSpray } from '../src/ocean/rotor-spray.js'

test('rotor spray tracks the committed footprint and releases only owned resources',()=>{
  const scene=new Scene()
  const pool=createInteractionField({size:129,style:'storm',swellScale:0})
  const sea=createBluewater(scene,{size:128,interaction:pool})
  const before=scene.children.slice()
  const ring={x:4,z:-2,vx:1,vz:-2,radius:6.1,width:2,intensity:1,airSpeed:22,height:9,time:1,pressure:.12}
  let footprint:typeof ring|null=null
  const source=Object.defineProperty(pool,'downwash',{get:()=>footprint}) as Parameters<typeof createRotorSpray>[2]['interaction']
  assert.throws(()=>createRotorSpray(scene,sea,{direction:NaN,interaction:source}),RangeError)
  assert.throws(()=>createRotorSpray(scene,sea,{windSpeed:-1,interaction:source}),RangeError)
  const spray=createRotorSpray(scene,sea,{interaction:source})
  const layers=spray.objects
  assert.deepEqual(scene.children.slice(before.length),[spray.mesh])
  assert.deepEqual(layers,[spray.mesh])
  assert.deepEqual(spray.particles.map(m=>m.geometry.instanceCount),[24576,131072])
  let released=0,borrowed=0
  for(const mesh of [...layers,...spray.particles]){
    assert.equal(mesh.material.depthWrite,false)
    mesh.geometry.addEventListener('dispose',()=>released++)
    mesh.material.addEventListener('dispose',()=>released++)
  }
  for(const mesh of spray.particles){
    for(const key of ['rotorFlow','rotorSource']){
      const attr=mesh.geometry.getAttribute(key)
      assert.equal(attr.count,mesh.geometry.instanceCount)
      assert.ok(attr.array.every(n=>n>=0&&n<=1))
    }
  }
  sea.waves.bands[0].shape.addEventListener('dispose',()=>borrowed++)
  const visibility=(expected:boolean)=>assert.ok(layers.every(m=>m.visible===expected))
  spray.update(renderer,0)
  visibility(false)
  footprint=ring
  spray.update(renderer,1)
  visibility(true)
  spray.update(renderer,1,{enabled:false})
  visibility(false)
  footprint={...ring,airSpeed:3}
  spray.update(renderer,2)
  visibility(false)
  footprint={...ring,intensity:0}
  spray.update(renderer,3)
  visibility(false)
  assert.throws(()=>spray.update(renderer,NaN),RangeError)
  spray.dispose()
  spray.dispose()
  assert.throws(()=>spray.update(renderer,3),/disposed/)
  assert.equal(released,6)
  assert.equal(borrowed,0)
  assert.deepEqual(scene.children,before)
  sea.dispose()
  assert.equal(borrowed,1)
  pool.dispose()
})
