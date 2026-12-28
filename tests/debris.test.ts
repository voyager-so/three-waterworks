import test from 'node:test'
import assert from 'node:assert/strict'
import {StorageBufferAttribute,type ComputeNode,type WebGPURenderer} from 'three/webgpu'
import {createRiverDebris} from '../src/river-debris'

const grid={width:12,height:16,dx:.25}
const prop={x:0,z:0,yaw:.35,draft:.12,radius:.4}
function state(){
  const water=new StorageBufferAttribute(grid.width*grid.height,4)
  for(let i=0;i<water.count;i++)water.setXYZW(i,i<96?0:.75,0,0,.25)
  return water
}

test('bottom heights, yaw and grounded state exist before any GPU work',()=>{
  const water=state()
  const field=createRiverDebris(water,{...grid,props:[{...prop,z:-1},{...prop,z:1}]})
  const initial=field.poses.array
  assert.equal(field.poses.count,2)
  assert.deepEqual([...initial],Array.from(Float32Array.of(0,.25,-1,.35,0,.88,1,.35)))
  assert.deepEqual([...field.motion.array],[0,0,0,0,0,0,0,1])
  assert.throws(()=>field.setSluice(0,0),/configured/)
  field.dispose()
  water.dispose()
})

test('fixed pairs, gate validation and borrowed lifetime',()=>{
  const water=state()
  const field=createRiverDebris(water,{...grid,sluice:{row:4,left:-.44,right:.5},props:[prop]})
  let released=0,borrowed=0
  for(const owned of [field.poses,field.motion])owned.addEventListener('dispose',()=>released++)
  water.addEventListener('dispose',()=>borrowed++)
  const batches:ComputeNode[][]=[]
  const renderer={hasInitialized:()=>true,compute(passes:ComputeNode[]){batches.push(passes)}} as unknown as WebGPURenderer
  field.step(renderer,1/120)
  assert.equal(batches.length,0)
  field.setSluice(0,0)
  field.step(renderer,1/120)
  field.step(renderer,1)
  assert.equal(batches.length,4)
  assert.ok(batches.every(nodes=>nodes===batches[0]&&nodes.length===2))
  for(const pass of batches[0])pass.addEventListener('dispose',()=>released++)
  assert.throws(()=>field.step({...renderer} as WebGPURenderer,.1),/another renderer/)
  assert.throws(()=>field.step(renderer,Infinity),RangeError)
  assert.throws(()=>field.setSluice(.2,-.2),RangeError)
  field.dispose();field.dispose()
  assert.equal(released,4)
  assert.equal(borrowed,0)
  assert.throws(()=>field.step(renderer,.1),/disposed/)
  assert.throws(()=>field.setSluice(0,0),/disposed/)
  water.dispose()
})

test('reject mismatched grids, unsafe group size and impossible footprints',()=>{
  const water=state()
  for(const props of [[],Array(513).fill(prop),...[{x:1.2},{z:-2},{yaw:Infinity},{draft:0},{radius:-1}]
    .map(item=>[{...prop,...item}])])assert.throws(()=>createRiverDebris(water,{...grid,props}),RangeError)
  assert.throws(()=>createRiverDebris(water,{...grid,width:15,props:[prop]}),RangeError)
  assert.throws(()=>createRiverDebris(water,{...grid,sluice:{row:0,left:0,right:0},props:[prop]}),RangeError)
  water.dispose()
})

test('debris wakes borrow distinct float32 labels and add no dispatches',()=>{
  const water=state(),foam=state()
  for(const wakeFoam of [water,new StorageBufferAttribute(water.count,1),
    new StorageBufferAttribute(water.count-1,4),new StorageBufferAttribute(new Uint32Array(water.count*4),4),
    new StorageBufferAttribute(water.array,4)]){
    assert.throws(()=>createRiverDebris(water,{...grid,wakeFoam,props:[prop]}),/foam/)
    if(wakeFoam!==water)wakeFoam.dispose()
  }
  let released=0,calls=0
  foam.addEventListener('dispose',()=>released++)
  const field=createRiverDebris(water,{...grid,wakeFoam:foam,props:[prop]})
  field.step({hasInitialized:()=>true,compute(passes:ComputeNode[]){
    assert.equal(passes.length,2)
    calls++
  }} as unknown as WebGPURenderer,1/60)
  assert.equal(calls,1)
  field.dispose()
  assert.equal(released,0)
  foam.dispose();water.dispose()
})
