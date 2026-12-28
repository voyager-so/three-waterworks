import { testRenderer as renderer, testCamera as camera } from './frame-fixtures'
import test from 'node:test'
import assert from 'node:assert/strict'
import {Scene,StorageBufferAttribute,type ComputeNode,type InstancedBufferGeometry,type Mesh,type WebGPURenderer} from 'three/webgpu'
import {createWheelSpray} from '../src/wheel-spray'

const layout={width:20,height:24,dx:.2}
const pose={x:0,z:0,heading:Math.PI/2,speed:9}

test('wheel spray validates dimensions, pose, timer and initialization',()=>{
  const scene=new Scene(),state=new StorageBufferAttribute(480,4)
  for(const bad of [{width:5},{height:-1},{dx:0},{track:0},{wheelbase:Infinity},{radius:NaN},{tireWidth:-1}])
    assert.throws(()=>createWheelSpray(scene,state,{...layout,...bad}),RangeError)
  assert.equal(scene.children.length,0)
  const spray=createWheelSpray(scene,state,layout)
  for(const bad of [{x:Infinity},{z:NaN},{speed:NaN},{heading:Infinity}])
    assert.throws(()=>spray.update(renderer,.1,{vehicle:{...pose,...bad}}),RangeError)
  assert.throws(()=>spray.update(renderer,-.5,{vehicle:pose}),RangeError)
  spray.update(renderer,0,{vehicle:pose})
  assert.throws(()=>spray.prepare({hasInitialized:()=>false} as WebGPURenderer,camera),/Initialize/)
  spray.dispose()
  state.dispose()
})

test('four contacts per sample, fixed draw counts, paused deduplication, disable, rewind and release',()=>{
  const scene=new Scene(),state=new StorageBufferAttribute(480,4)
  const spray=createWheelSpray(scene,state,layout)
  const calls:ComputeNode[]=[]
  const renderer={hasInitialized:()=>true,compute(n:ComputeNode){calls.push(n)}} as unknown as WebGPURenderer
  let borrowed=0,owned=0
  state.addEventListener('dispose',()=>borrowed++)
  assert.equal(scene.children.length,2)
  const meshes=scene.children as Mesh<InstancedBufferGeometry>[]
  assert.deepEqual(meshes.map(m=>m.geometry.instanceCount),[4,19968])
  for(const m of meshes){
    m.geometry.addEventListener('dispose',()=>owned++)
    if(!Array.isArray(m.material))m.material.addEventListener('dispose',()=>owned++)
  }
  spray.prepare(renderer,camera)
  assert.equal(calls.length,0)
  for(let i=0;i<=240;i++){
    spray.update(renderer,i/120,{vehicle:{...pose,x:i*pose.speed/120}})
    spray.prepare(renderer,camera)
    spray.prepare(renderer,camera)
  }
  assert.equal(calls.length,121)
  assert.equal(calls[0].count,4)
  assert.ok(calls.every(n=>n===calls[0]))
  calls[0].addEventListener('dispose',()=>owned++)
  assert.ok(meshes.every(m=>m.visible))
  spray.update(renderer,2,{vehicle:{...pose,x:18},enabled:false})
  spray.prepare(renderer,camera)
  assert.equal(calls.length,121)
  assert.ok(meshes.every(m=>!m.visible))
  for(const [t,x] of [[2,18],[.01,0],[.01,50],[2,51]]){
    spray.update(renderer,t,{vehicle:{...pose,x,speed:-3}})
    assert.ok(meshes.every(m=>!m.visible))
    spray.prepare(renderer,camera)
    assert.ok(meshes.every(m=>m.visible))
  }
  assert.equal(calls.length,125)
  assert.throws(()=>spray.prepare({...renderer} as WebGPURenderer,camera),/another renderer/)
  spray.dispose()
  spray.dispose()
  assert.equal(owned,5)
  assert.equal(borrowed,0)
  assert.equal(scene.children.length,0)
  assert.throws(()=>spray.update(renderer,0,{vehicle:pose}),/disposed/)
  assert.throws(()=>spray.prepare(renderer,camera),/disposed/)
  state.dispose()
})
