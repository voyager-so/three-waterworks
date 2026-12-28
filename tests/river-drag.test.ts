import test from 'node:test'
import assert from 'node:assert/strict'
import {StorageBufferAttribute,type WebGPURenderer} from 'three/webgpu'
import {createRiverDrag} from '../src/river-drag'

const grid={width:320,height:224,dx:.125}
const section={x:0,z:0,bottom:.25,width:1.9,length:3.8}
const pose={x:0,y:0,z:0,heading:Math.PI*.5,vx:4,vz:0}
test('drag bounds dispatch to the body, skips distant poses and borrows storage',()=>{
  const state=new StorageBufferAttribute(grid.width*grid.height,4)
  let released=0,calls=0
  state.addEventListener('dispose',()=>released++)
  const renderer={hasInitialized:()=>true,compute(){calls++}} as unknown as WebGPURenderer
  const push=createRiverDrag(state,{...grid,sections:[section]})
  assert.ok(push.cells<2000)
  push.apply(renderer,{body:{...pose,x:60}})
  assert.equal(calls,0)
  push.apply(renderer,{body:pose})
  push.apply(renderer,{body:{...pose,z:14.01}})
  assert.equal(calls,2)
  assert.throws(()=>push.apply({...renderer} as WebGPURenderer,{body:pose}),/same initialized/)
  assert.throws(()=>push.apply(renderer,{body:{...pose,turnRate:NaN}}),RangeError)
  push.dispose();push.dispose()
  assert.throws(()=>push.apply(renderer,{body:pose}),/disposed/)
  assert.equal(released,0)
  state.dispose()
})
test('invalid bodies and grid mismatches fail before dispatch',()=>{
  const state=new StorageBufferAttribute(320*224,4)
  for(const bad of [[],Array(17).fill(section),[{...section,length:.01}],[{...section,bottom:Infinity}]])
    assert.throws(()=>createRiverDrag(state,{...grid,sections:bad}),RangeError)
  assert.throws(()=>createRiverDrag(state,{...grid,width:1,sections:[section]}),RangeError)
  state.dispose()
})
