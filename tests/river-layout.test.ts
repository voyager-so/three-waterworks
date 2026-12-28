import { testCamera as camera } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Scene, StorageBufferAttribute, type ComputeNode, type WebGPURenderer } from 'three/webgpu'
import { createRiverField, createRiverSurface, createRiverSpray, createRiverState } from '../src'

test('asymmetric extensions leave odd-width cells aligned with GPU material coordinates',()=>{
  const options={width:13,height:9,dx:.375,upstreamExtension:.5,downstreamExtension:0}
  const {width,height,dx}=options
  const scene=new Scene()
  const field=createRiverField(createRiverState(new Float32Array(width*height),.3),options)
  const water=createRiverSurface(scene,field,{...options,centerline:z=>z/2})
  const spray=createRiverSpray(scene,field,options)
  const [surface,jets]=scene.children as Mesh[]
  const p=surface.geometry.getAttribute('position')
  assert.equal(p.count,width*(height+2))
  assert.equal(p.getZ(0),-2)
  assert.equal(p.getX(0),-2.5)
  assert.equal(p.getZ(width),-1.5-dx)
  for(let i=0;i<width*height;i++){
    assert.equal(p.getX(i+2*width),field.foam.array[4*i+1])
    assert.equal(p.getZ(i+2*width),field.foam.array[4*i+2])
  }
  assert.equal(jets.geometry.indirect!.array[1],3*width*height)
  let compact=0
  spray.prepare({compute(nodes:ComputeNode[]){compact=Number(nodes[1].count)}} as unknown as WebGPURenderer,camera)
  assert.equal(compact,width*height)
  water.dispose();spray.dispose();field.dispose()
  assert.equal(scene.children.length,0)
})

test('closed basins skip extensions and preserve the grid including far boundaries',()=>{
  const scene=new Scene()
  for(const [width,height] of [[2,2],[191,4],[67,1001]]){
    const state=new StorageBufferAttribute(width*height,4),foam=new StorageBufferAttribute(width*height,4)
    const water=createRiverSurface(scene,{state,foam},{width,height,dx:.4,upstreamExtension:0,downstreamExtension:0,
      centerline:()=>{throw Error('Closed basin requested a centerline')}})
    const geometry=(scene.children[0] as Mesh).geometry
    const p=geometry.getAttribute('position')
    assert.equal(p.count,width*height)
    assert.equal(p.getX(0),Math.fround(-.2*(width-1)))
    assert.equal(p.getZ(p.count-1),Math.fround(.2*(height-1)))
    assert.equal(geometry.index!.count,6*(width-1)*(height-1))
    assert.equal(geometry.index!.getX(geometry.index!.count-2),width*height-1)
    water.dispose();state.dispose();foam.dispose()
  }
})

test('both render layers reject incompatible dimensions, storage and unsafe extensions before attachment',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(12,4),foam=new StorageBufferAttribute(12,4)
  const wrong=new StorageBufferAttribute(new Uint32Array(48),4)
  const grid={width:4,height:3}
  for(const create of [createRiverSpray,createRiverSurface]){
    assert.throws(()=>create(scene,{state,foam:wrong},grid),RangeError)
    for(const invalid of [{width:1,height:12},{width:4.1},{height:5},{dx:0},{dx:NaN},{dx:1e-80},
      {upstreamExtension:-.1},{downstreamExtension:Infinity},{upstreamExtension:1e7}]){
      assert.throws(()=>create(scene,{state,foam},{...grid,...invalid}),RangeError)
    }
  }
  assert.equal(scene.children.length,0)
  state.dispose();foam.dispose();wrong.dispose()
})
