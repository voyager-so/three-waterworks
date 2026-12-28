import { testRenderer as renderer } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Scene } from 'three/webgpu'
import { createFeeder } from '../src/cascade-feeder'
import { createCascadeSheet } from '../src/cascade-sheet'

test('cascade and feeder seek, validate live controls and release all resources once',()=>{
  const scene=new Scene()
  const sheet=createCascadeSheet(scene)
  const feeder=createFeeder(scene)
  const meshes=[...scene.children]
  assert.equal(meshes.length,5)
  let geometries=0,materials=0
  for(const mesh of meshes){
    assert.ok(mesh instanceof Mesh)
    mesh.geometry.addEventListener('dispose',()=>geometries++)
    mesh.material.addEventListener('dispose',()=>materials++)
  }
  for(const part of [sheet,feeder]){
    part.update(renderer,250,{discharge:.25})
    part.update(renderer,0,{discharge:1.5})
    assert.throws(()=>part.update(renderer,0,{discharge:1.51}),RangeError)
    assert.throws(()=>part.update(renderer,NaN),RangeError)
    part.dispose()
    part.dispose()
    assert.throws(()=>part.update(renderer,0),/disposed/)
  }
  assert.equal(scene.children.length,0)
  assert.equal(geometries,5)
  assert.equal(materials,5)
})

test('feeder aligns with a custom ledge and bakes local turbulence around obstacles',()=>{
  const scene=new Scene()
  assert.throws(()=>createFeeder(scene,{rocks:[{x:1,z:0,radius:0}]}),RangeError)
  assert.equal(scene.children.length,0)
  const feeder=createFeeder(scene,{width:4,height:6,lipZ:3,rocks:[{x:1,z:0,radius:.8}]})
  const mesh=scene.children[0]
  assert.ok(mesh instanceof Mesh)
  const geometry=mesh.geometry
  geometry.computeBoundingBox()
  assert.deepEqual(geometry.boundingBox.min.toArray(),[-2,6,-57])
  assert.deepEqual(geometry.boundingBox.max.toArray(),[2,6,3])
  const field=geometry.getAttribute('riverWake')
  const pos=geometry.getAttribute('position')
  let peak=0
  for(let i=0;i<field.count;i++){
    if(pos.getZ(i)<-5)assert.equal(field.getY(i),0)
    peak=Math.max(peak,field.getY(i))
  }
  assert.ok(peak>.9)
  feeder.dispose()
})
