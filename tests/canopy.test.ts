import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,Float32BufferAttribute} from 'three/webgpu'
import {indexCanopy} from '../demo/river-terrain'

test('canopy indexing preserves order and does not weld across tint seams',()=>{
  const points=[0,0,0,1,0,0,0,1,0,0,0,0,1,0,0,0,-1,0]
  const tints=[1,0,0,1,0,0,0,0,1,1,0,0,0,1,0,1,1,0]
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(points,3))
  g.setAttribute('color',new Float32BufferAttribute(tints,3))
  indexCanopy(g)
  assert.deepEqual(Array.from(g.index!.array),[0,1,2,0,3,4])
  for(const key of ['position','color']){
    const array=g.attributes[key].array
    const restored=Array.from(g.index!.array).flatMap(i=>Array.from(array.slice(3*i,3*i+3)))
    assert.deepEqual(restored,key==='color'?tints:points)
  }
  g.dispose()
})
