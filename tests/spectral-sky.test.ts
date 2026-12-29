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

test('a storm front shares its low sun with the water and respects overcast',()=>{
  const scene=new Scene()
  const sky=createOceanSky(scene,{stormFront:true})
  const dark=createOceanSky(scene,{stormFront:true,lowOvercast:true})
  const plain=createOceanSky(scene,{lowOvercast:true})
  try{
    const sun=sky.sun.value.clone()
    assert.ok(sun.y>0&&sun.y<.2&&sky.sunColor.value.b>dark.sunColor.value.b)
    assert.deepEqual(dark.sunColor.value,plain.sunColor.value)
    assert.deepEqual(dark.sun.value,plain.sun.value)
    sky.update(renderer,10,{style:'day'})
    assert.ok(sky.sun.value.y>.4)
    sky.update(renderer,20,{style:'storm'})
    assert.deepEqual(sky.sun.value,sun)
  }finally{sky.dispose();dark.dispose();plain.dispose()}
})
