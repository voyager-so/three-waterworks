import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene, Vector3, type Mesh, type WebGPURenderer, type ComputeNode } from 'three/webgpu'
import { createSpindrift } from '../src/spectral/drift'
import { createWaveBands } from '../src/spectral/bands'

test('offshore lists preserve direct draws and cache only the same backend/time/XZ',()=>{
  const bands=createWaveBands({size:128})
  const scene=new Scene()
  const spray=createSpindrift(scene,bands,1.04,14)
  const commands=scene.children.map(mesh=>(mesh as Mesh).geometry.indirect!)
  assert.deepEqual(commands.map(c=>Array.from(c.array)),[[6,192**2,0,0,0],[6,256**2,0,0,0]])
  const eye=new Vector3(6,4,10)
  const calls:ComputeNode[][]=[]
  const renderer={backend:{},compute(passes:ComputeNode[]){calls.push(passes)}} as unknown as WebGPURenderer
  const prepare=()=>spray.prepare(renderer,eye)
  spray.update(1,false)
  prepare()
  assert.equal(calls.length,0)
  spray.update(1)
  prepare()
  assert.deepEqual(calls[0].map(p=>p.name),[
    'Clear offshore spray','Classify offshore spray','Scan offshore spray','Scatter offshore spray',
  ])
  assert.equal(calls[0][1].count,102400)
  eye.y=-4
  prepare()
  spray.prepare({...renderer} as WebGPURenderer,eye)
  assert.equal(calls.length,1)
  eye.x+=.001
  prepare()
  eye.z+=.001
  prepare()
  spray.update(0,false)
  prepare()
  assert.equal(calls.length,3)
  spray.update(0)
  prepare()
  spray.prepare({...renderer,backend:{}} as WebGPURenderer,eye)
  prepare()
  assert.equal(calls.length,6)
  assert.throws(()=>spray.prepare(renderer,new Vector3(0,NaN,0)),RangeError)
  assert.throws(()=>spray.update(NaN),RangeError)
  let released=0
  for(const item of [...commands,...calls[0]])item.addEventListener('dispose',()=>released++)
  spray.dispose();spray.dispose()
  assert.equal(released,6)
  assert.equal(scene.children.length,0)
  assert.throws(prepare,/disposed/)
  assert.throws(()=>spray.update(1),/disposed/)
  bands.dispose()
})

test('failed preparation can be retried and still air skips computation',()=>{
  const scene=new Scene()
  const bands=createWaveBands({size:128})
  const eye=new Vector3()
  let attempts=0
  const renderer={compute(){if(++attempts===1)throw Error('failed')}} as unknown as WebGPURenderer
  for(const speed of [3,12]){
    const spray=createSpindrift(scene,bands,0,speed)
    spray.update(.1)
    if(speed===12)assert.throws(()=>spray.prepare(renderer,eye),/failed/)
    spray.prepare(renderer,eye)
    assert.equal(attempts,speed===3?0:2)
    spray.dispose()
  }
  bands.dispose()
})

test('the gale releases both spray layers without taking ownership of its source maps',()=>{
  const bands=createWaveBands({size:128}),scene=new Scene()
  const {shape:field,slope:map}=bands.bands[0]
  let borrowed=0,released=0
  for(const texture of [field,map])texture.addEventListener('dispose',()=>borrowed++)
  const spray=createSpindrift(scene,bands,1.56,28,undefined,true,{field,map})
  for(const child of scene.children){
    const mesh=child as Mesh
    mesh.geometry.addEventListener('dispose',()=>released++)
    if(!Array.isArray(mesh.material))mesh.material.addEventListener('dispose',()=>released++)
  }
  spray.update(13,true)
  assert.equal(scene.children.filter(child=>child.visible).length,2)
  spray.dispose();spray.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(released,4)
  assert.equal(borrowed,0)
  bands.dispose()
  assert.equal(borrowed,2)
})
