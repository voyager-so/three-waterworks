import assert from 'node:assert/strict'
import {test} from 'node:test'
import {BoxGeometry,Mesh,Scene} from 'three/webgpu'
import {bakeCoastalTerrain,encodeCoastalTerrain,decodeCoastalTerrain,createOcean} from '../src/index.js'

test('cached coast survives transfer, unaligned input and independent lifetimes',()=>{
  const mesh=new Mesh(new BoxGeometry(7,2,6))
  mesh.position.set(3,0,-6)
  const terrain=bakeCoastalTerrain(mesh,{size:96,fallbackDepth:1.35})
  const original=encodeCoastalTerrain(terrain)
  const moved=structuredClone(original,{transfer:[original]})
  assert.equal(original.byteLength,0)
  const blob=new Uint8Array(moved.byteLength+5)
  blob.set(new Uint8Array(moved),3)
  const restored=decodeCoastalTerrain(blob.subarray(3,-2))
  blob.fill(0)
  assert.deepEqual(restored.waterline,terrain.waterline)
  assert.deepEqual(restored.shoaling.atlas.array,terrain.shoaling.atlas.array)
  assert.deepEqual(encodeCoastalTerrain(restored),moved)
  terrain.dispose()
  const ocean=createOcean(new Scene(),restored)
  for(const [x,z] of [[0,0],[1,-8],[-22,5],[32,32]]){
    assert.deepEqual(ocean.sample(x,z),restored.shoaling.sample(x,z,0,'reef'))
  }
  ocean.dispose()
  restored.dispose()
  mesh.geometry.dispose()
})

test('terrain loader rejects bad versions, lengths, dimensions and out-of-range values',()=>{
  const bytes=new ArrayBuffer(8+4*(32*32+8*129*129))
  const view=new DataView(bytes)
  const bad=(b=bytes)=>assert.throws(()=>decodeCoastalTerrain(b),RangeError)
  bad();bad(bytes.slice(0,2))
  view.setUint32(0,0x31545343,true)
  bad()
  view.setUint32(4,32,true)
  bad(bytes.slice(0,-1))
  for(const value of [NaN,-Infinity,2.51]){
    view.setFloat32(8,value,true)
    bad()
  }
  view.setFloat32(8,-2.5,true)
  view.setFloat32(bytes.byteLength-4,NaN,true)
  bad()
})
