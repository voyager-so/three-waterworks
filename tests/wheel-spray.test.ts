import { testRenderer as renderer, testCamera as camera } from './frame-fixtures'
import test from 'node:test'
import assert from 'node:assert/strict'
import {Frustum,Scene,StorageBufferAttribute,type ComputeNode,type WebGPURenderer} from 'three/webgpu'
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

test('four contacts per sample, bounded draw counts, paused deduplication, disable, rewind and release',()=>{
  const scene=new Scene(),state=new StorageBufferAttribute(480,4)
  const spray=createWheelSpray(scene,state,layout)
  const calls:ComputeNode[]=[]
  const renderer={hasInitialized:()=>true,compute(n:ComputeNode){calls.push(n)}} as unknown as WebGPURenderer
  let borrowed=0,owned=0
  state.addEventListener('dispose',()=>borrowed++)
  assert.deepEqual(scene.children,[spray.mesh])
  const meshes=spray.objects
  assert.equal(meshes.length,2)
  assert.deepEqual(meshes.map(m=>m.geometry.index!.count),[6,6])
  assert.equal(spray.particles.geometry.instanceCount,4*96*256)
  assert.notEqual(spray.particles.parent,scene)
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
    assert.equal(spray.particles.geometry.instanceCount,4*Math.min(96,Math.floor(i/2)+1)*256)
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
    assert.equal(spray.particles.geometry.instanceCount,4*256)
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

test('medium retains all four contact histories at half the launch density',()=>{
  const scene=new Scene(),state=new StorageBufferAttribute(480,4)
  const spray=createWheelSpray(scene,state,{...layout,quality:'medium'})
  assert.equal(spray.particles.geometry.instanceCount,4*96*128)
  spray.dispose()
  state.dispose()
})

test('spray shares the scene callback and only restores the hook it owns',()=>{
  const scene=new Scene(),state=new StorageBufferAttribute(480,4)
  let calls=0
  const before=()=>{calls++}
  scene.onBeforeRender=before
  const a=createWheelSpray(scene,state,layout)
  const run=scene.onBeforeRender
  const b=createWheelSpray(scene,state,layout)
  assert.equal(scene.onBeforeRender,run)
  a.dispose()
  assert.equal(scene.onBeforeRender,run)
  // Both sources are idle, so this needs no renderer work.
  Reflect.apply(run,scene,[renderer,scene,camera,null])
  assert.equal(calls,1)
  b.dispose()
  assert.equal(scene.onBeforeRender,before)
  const c=createWheelSpray(scene,state,layout)
  const replacement=()=>{}
  scene.onBeforeRender=replacement
  c.dispose()
  assert.equal(scene.onBeforeRender,replacement)
  state.dispose()
})

test('density runs once before the main view and skips an oblique mirror',()=>{
  const scene=new Scene(),state=new StorageBufferAttribute(480,4)
  const spray=createWheelSpray(scene,state,layout)
  let draws=0
  const r={
    getRenderTarget:()=>null,getClearAlpha:()=>1,getClearColor(){},setClearColor(){},
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getMRT:()=>null,setMRT(){},setRenderTarget(){},
    currentSamples:1,render(cloud:Scene){assert.equal(cloud,spray.particles.parent);draws++},
  }
  spray.mesh.visible=true
  const mirror=camera.clone()
  mirror.projectionMatrix.elements[6]=.5
  const frustum=new Frustum()
  assert.equal(spray.mesh.intersectsFrustum(frustum.setFromProjectionMatrix(mirror.projectionMatrix)),false)
  assert.equal(spray.mesh.intersectsFrustum(frustum.setFromProjectionMatrix(camera.projectionMatrix)),true)
  Reflect.apply(scene.onBeforeRender,scene,[r,scene,mirror,null])
  assert.equal(draws,0)
  const target={width:801,height:599}
  const view={...r,getRenderTarget:()=>target}
  Reflect.apply(scene.onBeforeRender,scene,[view,scene,camera,target])
  assert.equal(draws,1)
  Reflect.apply(spray.mesh.onBeforeRender,spray.mesh,[view,scene,camera])
  assert.equal(draws,1)
  // If the application replaces the scene hook the mesh still prepares itself.
  Reflect.apply(spray.mesh.onBeforeRender,spray.mesh,[view,scene,camera])
  assert.equal(draws,2)
  spray.dispose()
  state.dispose()
})
