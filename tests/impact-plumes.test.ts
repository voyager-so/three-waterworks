import { testCamera as camera } from './frame-fixtures'
import test from 'node:test'
import assert from 'node:assert/strict'
import {Scene,StorageBufferAttribute,type ComputeNode,type WebGPURenderer} from 'three/webgpu'
import {createImpactPlumes} from '../src/impact-plumes'

const layout={width:20,height:24,dx:.2}

test('sparse cliff latch skips pause, disabled frames and flat beds, rewinds, and retires resources',()=>{
  const scene=new Scene(),water=new StorageBufferAttribute(480,4),foam=new StorageBufferAttribute(480,4)
  const calls:ComputeNode[]=[]
  const renderer={hasInitialized:()=>true,compute(node:ComputeNode){calls.push(node)}} as unknown as WebGPURenderer
  assert.throws(()=>createImpactPlumes(scene,{state:water,foam},{...layout,height:25}),RangeError)
  const flat=createImpactPlumes(scene,{state:water,foam},layout)
  flat.update(renderer,0)
  flat.prepare(renderer,camera)
  assert.ok(scene.children.every(child=>!child.visible))
  assert.equal(calls.length,0)
  flat.dispose()
  for(let i=240;i<480;i++)water.setW(i,2.6)
  const spray=createImpactPlumes(scene,{state:water,foam},layout)
  let owned=0,borrowed=0
  for(const b of [water,foam])b.addEventListener('dispose',()=>borrowed++)
  assert.deepEqual(scene.children,[spray.mesh])
  assert.ok(!spray.mesh.visible)
  assert.equal(spray.objects.length,2)
  for(const mesh of spray.objects){
    mesh.geometry.addEventListener('dispose',()=>owned++)
    if(!Array.isArray(mesh.material))mesh.material.addEventListener('dispose',()=>owned++)
  }
  assert.throws(()=>spray.update(renderer,-.01),RangeError)
  assert.throws(()=>spray.update(renderer,NaN),RangeError)
  for(const t of [0,.17,.17,.9,.03]){
    spray.update(renderer,t)
    spray.prepare(renderer,camera)
    assert.ok(scene.children.every(child=>child.visible))
  }
  assert.equal(calls.length,4)
  assert.equal(calls[0].count,20)
  assert.ok(calls.every(node=>node===calls[0]))
  calls[0].addEventListener('dispose',()=>owned++)
  spray.update(renderer,.4,{enabled:false})
  spray.prepare(renderer,camera)
  assert.ok(scene.children.every(child=>!child.visible))
  spray.update(renderer,.4)
  assert.throws(()=>spray.prepare({...renderer} as WebGPURenderer,camera),/another renderer/)
  spray.prepare(renderer,camera)
  assert.equal(calls.length,5)
  spray.dispose()
  spray.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(owned,5)
  assert.equal(borrowed,0)
  assert.throws(()=>spray.update(renderer,0),/disposed/)
  assert.throws(()=>spray.prepare(renderer,camera),/disposed/)
  water.dispose()
  foam.dispose()
})

test('alternating terraces keep both draw counts and the sparse pass bounded',()=>{
  const scene=new Scene(),size=128
  const state=new StorageBufferAttribute(size*size,4),foam=new StorageBufferAttribute(size*size,4)
  for(let i=0;i<state.count;i++)state.setW(i,Math.floor(i/size)%6<3?0:2.6)
  const spray=createImpactPlumes(scene,{state,foam},{width:size,height:size,dx:.2})
  let sites=0
  const renderer={hasInitialized:()=>true,compute(pass:ComputeNode){sites=Number(pass.count)}} as unknown as WebGPURenderer
  spray.update(renderer,0)
  spray.prepare(renderer,camera)
  assert.equal(sites,1024)
  assert.equal(spray.particles.geometry.instanceCount,48*8*sites)
  assert.ok(spray.particles.geometry.instanceCount<=491520)
  assert.equal(scene.children.length,1)
  spray.dispose()
  state.dispose()
  foam.dispose()
})

test('wind-torn spray integrates the same wall cells into one particle field',()=>{
  const scene=new Scene(),state=new StorageBufferAttribute(480,4),foam=new StorageBufferAttribute(480,4)
  for(let i=240;i<480;i++)state.setW(i,2.6)
  const calls:ComputeNode[]=[]
  const renderer={hasInitialized:()=>true,compute(node:ComputeNode){calls.push(node)}} as unknown as WebGPURenderer
  const spray=createImpactPlumes(scene,{state,foam},{...layout,windTorn:true})
  for(const t of [0,.1,.1]){
    spray.update(renderer,t)
    spray.prepare(renderer,camera)
  }
  assert.deepEqual(calls.map(pass=>pass.count),[20,20])
  assert.equal(spray.particles.geometry.instanceCount,20*48*48)
  // Only the composite is in the scene. Both draws use two triangles.
  assert.equal(scene.children.length,1)
  assert.notEqual(spray.particles.parent,scene)
  assert.deepEqual(spray.objects.map(mesh=>mesh.geometry.index!.count/3),[2,2])
  let disposed=0
  for(const mesh of spray.objects)mesh.geometry.addEventListener('dispose',()=>disposed++)
  spray.dispose()
  assert.equal(disposed,2)
  assert.equal(scene.children.length,0)
  state.dispose();foam.dispose()
})

test('impact quality changes sampling density without changing wall coverage',()=>{
  const state=new StorageBufferAttribute(480,4),foam=new StorageBufferAttribute(480,4)
  for(let i=240;i<480;i++)state.setW(i,2.6)
  for(const quality of ['low','medium','high','ultra'] as const){
    const scene=new Scene()
    const spray=createImpactPlumes(scene,{state,foam},{...layout,quality})
    assert.equal(spray.particles.geometry.instanceCount,20*48*(quality==='high'||quality==='ultra'?48:16))
    spray.dispose()
    assert.equal(spray.particles.parent,null)
    assert.equal(scene.children.length,0)
  }
  state.dispose();foam.dispose()
})

test('optional fallout samples a clump per packet once per step and respects borrowed buffers',()=>{
  const state=new StorageBufferAttribute(480,4),foam=new StorageBufferAttribute(480,4)
  for(let i=240;i<480;i++)state.setW(i,2.6)
  const scene=new Scene(),options={...layout,returnFoam:true}
  assert.throws(()=>createImpactPlumes(scene,{state,foam:state},options),RangeError)
  const spray=createImpactPlumes(scene,{state,foam},options)
  const calls:ComputeNode[]=[]
  const renderer={hasInitialized:()=>true,compute(node:ComputeNode){calls.push(node)}} as unknown as WebGPURenderer
  for(const t of [0,.1,.1]){
    spray.update(renderer,t)
    spray.prepare(renderer,camera)
  }
  assert.deepEqual(calls.map(pass=>pass.count),[20,5760,20,5760])
  let released=0
  calls[1].addEventListener('dispose',()=>released++)
  const borrowed=()=>assert.fail('borrowed foam released')
  foam.addEventListener('dispose',borrowed)
  spray.dispose()
  assert.equal(released,1)
  foam.removeEventListener('dispose',borrowed)
  foam.dispose()
  state.dispose()
})
