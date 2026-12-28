import { makeTestRenderer } from './frame-fixtures'
import test from 'node:test'
import assert from 'node:assert/strict'
import type {ComputeNode,WebGPURenderer} from 'three/webgpu'
import {createInteractionField} from '../src/interaction'
import {createPlankton} from '../src/plankton'

test('plankton validates time, stationary patch and renderer ownership before work',()=>{
  const moving=createInteractionField({moving:true,size:32,style:'reef',swellScale:1})
  assert.throws(()=>createPlankton(moving),/stationary/)
  moving.dispose()
  const field=createInteractionField({size:32})
  const p=createPlankton(field)
  const renderer={hasInitialized:()=>true,compute(){}} as unknown as WebGPURenderer
  for(const dt of [-.1,NaN,Infinity])assert.throws(()=>p.step(renderer,dt),RangeError)
  assert.throws(()=>p.step({hasInitialized:()=>false} as WebGPURenderer,.01),/Initialize/)
  p.step(renderer,.01)
  assert.throws(()=>p.step({...renderer} as WebGPURenderer,.01),/another renderer/)
  p.dispose()
  assert.throws(()=>p.step(renderer,0),/disposed/)
  field.dispose()
})

test('plankton keeps stable read bindings and releases only owned buffers and passes',()=>{
  for(const foamHistory of [false,true]){
    const field=createInteractionField({foamHistory,size:97,style:'storm',swellScale:2})
    const calls:ComputeNode[][]=[]
    const renderer={hasInitialized:()=>true,compute(batch:ComputeNode[]){calls.push(batch)}} as unknown as WebGPURenderer
    const p=createPlankton(field)
    const light=p.light
    assert.equal(light.count,97*97)
    assert.equal(light.itemSize,4)
    assert.ok(light.array.every(v=>v===0))
    p.step(renderer,0)
    assert.equal(calls.length,0)
    for(const dt of [.01,1/60,.03,30])p.step(renderer,dt)
    assert.equal(p.light,light)
    assert.equal(calls.length,4)
    assert.ok(calls.every(batch=>batch===calls[0]))
    assert.deepEqual(calls[0].map(n=>n.count),[97*97,97*97])
    let borrowed=0,owned=0
    for(const b of [field.field,field.distance,field.foamHistory])b?.addEventListener('dispose',()=>borrowed++)
    light.addEventListener('dispose',()=>owned++)
    for(const node of calls[0])node.addEventListener('dispose',()=>owned++)
    p.dispose()
    p.dispose()
    assert.equal(owned,3)
    assert.equal(borrowed,0)
    field.dispose()
    assert.equal(borrowed,foamHistory?3:2)
  }
})

import {Scene} from 'three/webgpu'
import {createOcean} from '../src'

test('moonlight and wake lighting are independent, opt-in and owned by their ocean',()=>{
  const scene=new Scene()
  const dark=createOcean(scene,{lighting:'moonlight',size:65})
  assert.equal(dark.plankton,undefined)
  dark.dispose()
  const ocean=createOcean(scene,{lighting:'moonlight',plankton:true,foamHistory:true,size:65})
  const light=ocean.plankton!.light
  let released=0
  light.addEventListener('dispose',()=>released++)
  const calls:number[]=[]
  const renderer=makeTestRenderer(nodes=>{assert.ok(Array.isArray(nodes));calls.push(nodes.length)})
  ocean.glow.value=0
  ocean.step(renderer,1/60)
  assert.deepEqual(calls,[2,2])
  ocean.dispose()
  ocean.dispose()
  assert.equal(released,1)
  assert.equal(scene.children.length,0)
})
