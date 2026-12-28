import { testRenderer as renderer } from './frame-fixtures'
import { Scene, Group } from 'three/webgpu'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSurf } from '../src'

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
