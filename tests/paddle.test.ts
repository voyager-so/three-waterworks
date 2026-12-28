import {test} from 'node:test'
import assert from 'node:assert/strict'
import type {ComputeNode,WebGPURenderer} from 'three/webgpu'
import { createInteractionField, type InteractionField } from '../src/interaction'

function record(field:InteractionField){
  const submissions:ComputeNode[][]=[]
  const hits:number[][]=[],strokes:number[][]=[]
  const renderer={
    hasInitialized:()=>true,
    compute(passes:ComputeNode[]){
      if(passes[0].name!=='Water momentum')return
      submissions.push(passes)
      strokes.push(field['paddle'].value.toArray())
      hits.push(field['impact'].value.toArray())
    }
  } as unknown as WebGPURenderer
  return {renderer,submissions,strokes,hits}
}

test('directions normalize even at floating-point extremes and invalid strokes never consume a tick',()=>{
  const f=createInteractionField({size:129})
  const {renderer,strokes,submissions}=record(f)
  for(const k of [NaN,Infinity]){
    assert.throws(()=>f.stroke(k,0,1,0),RangeError)
    assert.throws(()=>f.stroke(0,k,1,0),RangeError)
    assert.throws(()=>f.stroke(0,0,k,0),RangeError)
    assert.throws(()=>f.stroke(0,0,1,k),RangeError)
    assert.throws(()=>f.stroke(0,0,1,0,k),RangeError)
  }
  f.stroke(0,0,0,0)
  f.stroke(0,0,1,0,-4)
  f.stroke(0,0,1,0,0)
  f.stroke(33,0,1,0)
  f.stroke(0,-40,0,1)
  f.stroke(1,2,Number.MAX_VALUE,Number.MAX_VALUE,3)
  f.stroke(-1,-2,0,-Number.MIN_VALUE)
  f.step(renderer,1/120)
  assert.equal(strokes.length,0)
  f.step(renderer,.05)
  assert.equal(strokes.length,3)
  assert.equal(strokes[0][0],1)
  assert.equal(strokes[0][1],2)
  for(const v of strokes[0].slice(2))assert.ok(Math.abs(v-Math.SQRT2)<1e-12)
  assert.deepEqual(strokes[1],[-1,-2,0,-1])
  assert.deepEqual(strokes[2],[0,0,0,0])
  assert.ok(submissions.every(batch=>batch===submissions[0]&&batch.length===2))
  f.dispose()
  assert.throws(()=>f.stroke(0,0,1,0),/disposed/)
})

test('paddle and splash queues cap and advance independently on the same simulation clock',()=>{
  const f=createInteractionField({size:129})
  const {renderer,strokes,hits}=record(f)
  f.splash(19,20,.33)
  for(let i=0;i<21;i++)f.stroke(i,-1,3,4,.5)
  for(let t=0;t<17;t++)f.step(renderer,1/60)
  assert.deepEqual(hits[0],[19,20,.33,0])
  assert.ok(hits.slice(1).flat().every(v=>v===0))
  for(let i=0;i<16;i++){
    assert.deepEqual(strokes[i].slice(0,2),[i+5,-1])
    assert.ok(Math.abs(strokes[i][2]-.3)<1e-12&&Math.abs(strokes[i][3]-.4)<1e-12)
  }
  assert.deepEqual(strokes[16],[0,0,0,0])
  f.dispose()
})

test('pending world strokes survive moving-window recentering and stale entries skip immediately',()=>{
  const f=createInteractionField({moving:true,size:129,style:'storm',swellScale:0})
  const {renderer,hits,strokes}=record(f)
  f.stroke(0,1,1,0)
  f.splash(0,1)
  f.stroke(1002,-499,-1,0)
  f.splash(1002,-499)
  f.follow(renderer,1000,-500)
  f.step(renderer,1/60)
  const {x,y}=f.origin.value
  assert.deepEqual(strokes[0],[1002-x,-499-y,-1,0])
  assert.deepEqual(hits[0],[1002-x,-499-y,1,0])
  f.dispose()
})
