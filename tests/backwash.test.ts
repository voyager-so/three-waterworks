import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PerspectiveCamera, Scene, StorageBufferAttribute, WebGPURenderer, WGSLNodeBuilder, type ComputeNode, type Mesh,
} from 'three/webgpu'
import { createBackwash } from '../src/backwash.js'
import { createRiverSurface } from '../src/river-surface.js'

test('backwash tracks a fixed bed with one persistent field and never owns solver state',()=>{
  const state=new StorageBufferAttribute(55,4)
  const calls:ComputeNode[]=[]
  const renderer={hasInitialized:()=>true,compute:(pass:ComputeNode)=>calls.push(pass)} as unknown as WebGPURenderer
  const backwash=createBackwash(state)
  assert.equal(backwash.film.array.byteLength,55*16)
  assert.ok(backwash.film.array.every(v=>v===0))
  for(const dt of [0,1/60,.05,12])backwash.step(renderer,dt)
  assert.equal(calls.length,4)
  assert.ok(calls.every(pass=>pass===calls[0]&&pass.count===55))
  let freed=0,borrowed=0
  calls[0].addEventListener('dispose',()=>freed++)
  backwash.film.addEventListener('dispose',()=>freed++)
  state.addEventListener('dispose',()=>borrowed++)
  for(const invalid of [0,-1,NaN,Infinity])assert.throws(()=>createBackwash(state,{drySeconds:invalid}),RangeError)
  for(const invalid of [-1,NaN,Infinity])assert.throws(()=>backwash.step(renderer,invalid),RangeError)
  assert.throws(()=>backwash.step({...renderer} as WebGPURenderer,0),/another renderer/)
  backwash.dispose()
  backwash.dispose()
  assert.equal(freed,2)
  assert.equal(borrowed,0)
  assert.throws(()=>backwash.step(renderer,0),/disposed/)
  state.dispose()
})

test('backwash shading is optional and requires a matching vec4 film',()=>{
  const scene=new Scene()
  const canvas={width:640,height:360} as HTMLCanvasElement
  const renderer=new WebGPURenderer({canvas})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const state=new StorageBufferAttribute(55,4),foam=new StorageBufferAttribute(55,4)
  const invalid=new StorageBufferAttribute(55,1)
  const backwash=createBackwash(state)
  const layout={width:5,height:11,dx:.18}
  assert.throws(()=>createBackwash(invalid),RangeError)
  assert.throws(()=>createRiverSurface(scene,{state,foam},{...layout,backwash:invalid}),RangeError)
  let borrowed=0
  backwash.film.addEventListener('dispose',()=>borrowed++)
  for(const enabled of [true,false]){
    const surface=createRiverSurface(scene,{state,foam},{...layout,backwash:enabled?backwash.film:undefined})
    const builder=new WGSLNodeBuilder(scene.children[0] as Mesh,renderer) as WGSLNodeBuilder&{
      build():void;fragmentShader:string
    }
    builder.scene=scene
    builder.camera=new PerspectiveCamera()
    builder.build()
    assert.equal(builder.fragmentShader.includes('fn backwashLace'),enabled)
    surface.dispose()
    assert.equal(borrowed,0)
    assert.equal(scene.children.length,0)
  }
  backwash.dispose()
  for(const b of [state,foam,invalid])b.dispose()
})

test('the detailed swash uses the borrowed film only when selected',()=>{
  const renderer=new WebGPURenderer({canvas:{width:640,height:360} as HTMLCanvasElement})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const state=new StorageBufferAttribute(55,4),foam=new StorageBufferAttribute(55,4)
  const history=createBackwash(state)
  let freed=false
  history.film.addEventListener('dispose',()=>{freed=true})
  for(const [film,detailed] of [[true,true],[true,false],[false,true]]){
    const scene=new Scene()
    const surface=createRiverSurface(scene,{state,foam},{width:5,height:11,dx:.18,
      detailedSwash:detailed,backwash:film?history.film:undefined})
    const builder=new WGSLNodeBuilder(scene.children[0] as Mesh,renderer) as WGSLNodeBuilder&{
      build():void;fragmentShader:string;vertexShader:string
    }
    builder.scene=scene
    builder.camera=new PerspectiveCamera()
    builder.build()
    assert.equal(builder.fragmentShader.includes('fn washSheet'),film&&detailed)
    assert.equal(builder.vertexShader.includes('fn swashLift'),film&&detailed)
    assert.equal(builder.fragmentShader.includes('fn backwashLace'),film&&!detailed)
    surface.dispose()
    assert.equal(freed,false)
  }
  history.dispose();state.dispose();foam.dispose()
  assert.ok(freed)
})
