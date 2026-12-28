import { testRenderer as renderer } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Scene, Vector3 } from 'three/webgpu'
import { createOceanSky } from '../src/spectral/sky'

test('marine sky shares lighting state and validates before changing weather',()=>{
  const scene=new Scene()
  const sky=createOceanSky(scene)
  const mesh=scene.children[0] as Mesh
  const mat=mesh.material
  const storm=sky.sunColor.value.clone()
  sky.update(renderer,1,{style:'day'})
  assert.ok(sky.sunColor.value.b>storm.b)
  assert.equal(mesh.material,mat)
  sky.update(renderer,3,{style:'sunset',direction:new Vector3(1,1,0)})
  const expected=new Vector3(1,1,0).normalize()
  assert.ok(sky.sun.value.equals(expected))
  sky.update(renderer,4)
  assert.ok(sky.sun.value.equals(expected))
  assert.throws(()=>sky.update(renderer,NaN),RangeError)
  assert.throws(()=>sky.update(renderer,2,{style:'storm',direction:new Vector3()}),RangeError)
  assert.ok(sky.sun.value.equals(expected))
  sky.update(renderer,-2,{style:'storm'})
  assert.ok(sky.sunColor.value.equals(storm))
  let released=0
  mesh.geometry.addEventListener('dispose',()=>released++)
  sky.dispose()
  sky.dispose()
  assert.equal(released,1)
  assert.equal(scene.children.length,0)
  assert.throws(()=>sky.update(renderer,0),/disposed/)
})
