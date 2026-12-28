import test from 'node:test'
import assert from 'node:assert/strict'
import { StorageBufferAttribute,type WebGPURenderer } from 'three/webgpu'
import {createRiverQueries,locateRiver} from '../src/river-query'

const grid={width:4,height:3,dx:1,capacity:2}

test('query triangles reproduce barycentric positions including far edges',()=>{
  const out=new Float32Array(4)
  for(const width of [4,2048])for(let i=0;i<1000;i++){
    const x=(width-1)*((i%73)/72-.5),z=(width-1)*((i%47)/46-.5)
    locateRiver(out,0,{x,z},width,width,1)
    const [a,b,c,index]=out,k=Math.floor(index),right=index>k?1:0
    assert.ok(Math.min(a,b,c,index)>=0&&Math.abs(a+b+c-1)<1e-6)
    assert.ok(Math.abs(k%width+a*right+b-x-(width-1)/2)<1e-6)
    assert.ok(Math.abs(Math.floor(k/width)+a*right+c-z-(width-1)/2)<1e-6)
  }
  locateRiver(out,0,{x:2,z:0},4,3,1)
  assert.equal(out[3],-1)
})

test('query readback snapshots inputs, rejects overlap and defers disposal',async()=>{
  const state=new StorageBufferAttribute(12,4)
  let released=0,borrowed=0,done!:(v:ArrayBuffer)=>void
  state.addEventListener('dispose',()=>borrowed++)
  const q=createRiverQueries(state,grid)
  const renderer={hasInitialized:()=>true,compute(){},
    getArrayBufferAsync(out:StorageBufferAttribute,_target:null,offset:number,bytes:number){
      assert.equal(offset,0)
      assert.equal(bytes,32)
      out.addEventListener('dispose',()=>released++)
      return new Promise<ArrayBuffer>(resolve=>done=resolve)
    }} as unknown as WebGPURenderer
  const points=[{x:0,z:0}]
  await assert.rejects(q.sample(renderer,[{x:NaN,z:0}]),RangeError)
  await assert.rejects(q.sample(renderer,Array(3).fill(points[0])),RangeError)
  const reading=q.sample(renderer,points)
  points.length=0
  assert.ok(q.pending)
  await assert.rejects(q.sample(renderer,[]),/pending/)
  q.dispose()
  q.dispose()
  assert.equal(released,0)
  done(new Float32Array([3,1,4,-2,-1,0,0,0]).buffer)
  const ny=1/Math.hypot(1,1)
  assert.deepEqual(await reading,[{height:3,depth:1,velocity:{x:4,y:0,z:-2},normal:{x:ny,y:ny,z:-0}}])
  assert.equal(q.pending,false)
  assert.deepEqual([released,borrowed],[1,0])
  await assert.rejects(q.sample(renderer,[]),/disposed/)
  state.dispose()
})

test('a rejected readback can be retried without changing renderer ownership',async()=>{
  const state=new StorageBufferAttribute(12,4)
  const q=createRiverQueries(state,grid)
  let n=0
  const renderer={hasInitialized:()=>true,compute(){},async getArrayBufferAsync(){
    if(!n++)throw Error('read failed')
    return new ArrayBuffer(32)
  }} as unknown as WebGPURenderer
  const points=[{x:0,z:0}]
  await assert.rejects(q.sample(renderer,points),/read failed/)
  assert.ok(!q.pending)
  await assert.rejects(q.sample({...renderer} as WebGPURenderer,points),/same initialized/)
  assert.deepEqual(await q.sample(renderer,points),[null])
  q.dispose();state.dispose()
})
