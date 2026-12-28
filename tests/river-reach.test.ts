import { testRenderer as renderer } from './frame-fixtures'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import { Scene } from 'three/webgpu'
import { initialRiver } from '../demo/river'
import { createRuntime } from '../demo/runtime'
import { riverTimeStep, stepRiver } from '../src'

test('the live valley stays stable when switching between inlet extremes',()=>{
  const a=initialRiver(), b=new Float32Array(a.length)
  for(const flow of [.25,1.5]){
    const config={inletStage:3+.6*flow,inletSpeed:2.5*Math.sqrt(flow)}
    for(let i=0;i<24;i++){
      stepRiver(a,b,1/120,config)
      stepRiver(b,a,1/120,config)
    }
    assert.ok(riverTimeStep(a,config)>1/120)
    assert.ok(a.every((v,i)=>Number.isFinite(v) && (i%4!==0 || v>=0)))
  }
})

test('river and coast runtimes release all of their own objects across scene changes',()=>{
  const scene=new Scene()
  for(const id of ['river','cascade','reef'] as const){
    const runtime=createRuntime(scene,id,true,true)
    runtime.update(renderer,0,true,1,1)
    assert.ok(scene.children.length>0)
    assert.equal(!!runtime.ocean,id!=='river')
    assert.ok(Number.isFinite(runtime.cameraFloor(0,0)))
    runtime.dispose()
    assert.equal(scene.children.length,0)
  }
})
