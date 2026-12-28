import { makeTestRenderer } from './frame-fixtures'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import { DataTexture, Scene, StorageBufferAttribute } from 'three/webgpu'
import { uniform } from 'three/tsl'
import {createInteractionField, createOcean} from '../src'
import {createSurface} from '../src/surface'

test('history is optional, carries four components, and shares the two fixed solver passes',()=>{
  let ticks=0
  const renderer=makeTestRenderer(passes=>{assert.ok(Array.isArray(passes));assert.equal(passes.length,2);ticks++})
  const plain=createInteractionField({size:65})
  assert.equal(plain.foamHistory,undefined)
  plain.dispose()
  const scene=new Scene()
  const ocean=createOcean(scene,{size:65,foamHistory:true})
  const history=ocean.simulation.foamHistory!
  assert.equal(history.itemSize,4)
  assert.equal(history.count,65**2)
  assert.ok(history.array.every(x=>x===0))
  ocean.step(renderer,1/30)
  assert.equal(ticks,2)
  let releases=0
  history.addEventListener('dispose',()=>releases++)
  const view=createSurface(ocean.simulation.field,uniform(0),{foamHistory:history,style:'reef',size:65,reflections:false,transmission:false,swellScale:1,underwater:false})
  view.dispose()
  assert.equal(releases,0)
  ocean.dispose();ocean.dispose()
  assert.equal(releases,1)
  assert.equal(scene.children.length,0)
})

test('each surface owns and releases its filtered wake texture once',()=>{
  const cells=new StorageBufferAttribute(65**2,4)
  const maps=new Set<DataTexture>()
  let releases=0
  for(let i=1;i<=2;i++){
    const view=createSurface(cells,uniform(0))
    view.water.material.colorNode!.traverse(node=>{
      if('value' in node&&node.value instanceof DataTexture)maps.add(node.value)
    })
    assert.equal(maps.size,i)
    const map=[...maps][i-1]
    assert.ok(map.generateMipmaps)
    map.addEventListener('dispose',()=>releases++)
    view.dispose();view.dispose()
    assert.equal(releases,i)
  }
  cells.dispose()
})

test('a mismatched tracer grid is rejected before shader construction',()=>{
  const cells=new StorageBufferAttribute(64**2,4)
  for(const invalid of [new StorageBufferAttribute(64**2,1),new StorageBufferAttribute(63**2,4)]){
    assert.throws(()=>createSurface(cells,uniform(0),{foamHistory:invalid,style:'reef',size:64,reflections:false,transmission:false,swellScale:1,underwater:false}),RangeError)
    invalid.dispose()
  }
  cells.dispose()
})
