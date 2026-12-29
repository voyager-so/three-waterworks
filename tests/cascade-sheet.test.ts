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
  assert.equal(meshes.length,3)
  assert.equal(sheet.mesh.material.depthWrite,true)
  assert.ok(sheet.mesh.material.alphaTest>0)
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
  assert.equal(geometries,3)
  assert.equal(materials,3)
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

import { bins, launchRow, launchStream } from '../src/cascade-launch'
import { cascadeConfig } from '../src/cascade-config'

test('each launch normalizes the discharge and carries it unchanged through the history ring',()=>{
  const config=cascadeConfig()
  const stream=launchStream(config)
  const row=new Float32Array(bins*8)
  const sample=(tick:number)=>stream.buffer.array.slice(tick%stream.rows*row.length,(tick%stream.rows+1)*row.length)
  for(const tick of [1,8,25,120,121,207]){
    const flow=tick<121?.45:1.4
    stream.update(tick/60,flow)
    launchRow(row,0,tick,config,flow)
    assert.deepEqual(sample(tick),row)
    let sum=0
    for(let i=0;i<bins;i++)sum+=row[8*i+3]
    assert.ok(Math.abs(sum/bins-flow)<1e-6)
  }
  launchRow(row,0,120,config,.45)
  assert.deepEqual(sample(120),row)
  stream.update(2,.45)
  assert.deepEqual(sample(120),row)
  stream.dispose()
})

test('packets open and close gaps across the span without fixed interior channels',()=>{
  const config=cascadeConfig()
  const row=new Float32Array(bins*8)
  const min=new Float32Array(bins).fill(Infinity),max=new Float32Array(bins)
  for(let tick=0;tick<360;tick++){
    launchRow(row,0,tick,config,1)
    for(let i=0;i<bins;i++){
      const q=row[i*8+3]
      min[i]=Math.min(min[i],q)
      max[i]=Math.max(max[i],q)
    }
  }
  for(let i=12;i<bins-12;i++){
    assert.ok(min[i]<.5)
    assert.ok(max[i]>1.25)
  }
})
