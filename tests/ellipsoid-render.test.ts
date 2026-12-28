import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  Quaternion, Mesh, WebGPURenderer, WGSLNodeBuilder, PerspectiveCamera, RenderTarget, Scene, StorageBufferAttribute,
  Vector2, Vector3, WebGPUCoordinateSystem, type ComputeNode,
} from 'three/webgpu'
import { createParticleRenderer } from '../src/particles/renderer'

import {referenceChord} from './ellipsoid-render-gpu'

// Record pass topology and inspect generated shaders without a GPU device.
function stub(){
  const calls:{dst:RenderTarget|null,mesh:Mesh|undefined}[]=[]
  const dispatches:ComputeNode[][]=[]
  let target:RenderTarget|null=null
  const noop=()=>{}
  const renderer={
    coordinateSystem:WebGPUCoordinateSystem,hasInitialized:()=>true,
    getRenderTarget:()=>target,setRenderTarget:(dst:RenderTarget|null)=>{target=dst},
    getDrawingBufferSize:(v:Vector2)=>v.set(640,360),
    getMRT:()=>null,setMRT:noop,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,
    getClearAlpha:()=>1,getClearColor:noop,setClearColor:noop,getClearDepth:()=>1,setClearDepth:noop,
    compute(passes:ComputeNode[]){dispatches.push(passes)},
    render(obj:Scene|Mesh){
      calls.push({dst:target,mesh:obj instanceof Mesh?obj:obj.children[0] as Mesh})
    },
  } as unknown as WebGPURenderer
  return {renderer,calls,dispatches}
}

test('ellipsoid support clips in camera distance and reports the world-space chord',()=>{
  const camera=new PerspectiveCamera(60,1,.1,20)
  camera.coordinateSystem=WebGPUCoordinateSystem
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  const center=new Vector3(0,0,-3),radii=new Vector3(.8,1,1.25)
  const q=new Quaternion()
  const chord=(barrier=20)=>referenceChord(camera,center,radii,q,.5,.5,.4,barrier)
  const unit=2/(Math.PI*1.21**3)
  assert.ok(Math.abs(chord().depth-2.5)<1e-10)
  assert.ok(Math.abs(chord().path-unit)<1e-10)
  assert.ok(Math.abs(chord(2.75).path-unit*.25)<1e-10)
  assert.deepEqual(chord(2.4),{depth:0,path:0})
  q.setFromAxisAngle(new Vector3(0,1,0),Math.PI/2)
  assert.ok(Math.abs(chord().depth-2.68)<1e-10)
  assert.ok(Math.abs(chord().path-unit*.64)<1e-10)
  // The isotropic limit is independent of the orientation of its frame.
  radii.setScalar(1)
  assert.ok(Math.abs(chord().path-unit*.8)<1e-10)
  q.setFromAxisAngle(new Vector3(1,-2,3).normalize(),1.327)
  assert.ok(Math.abs(chord().depth-2.6)<1e-10)
  assert.ok(Math.abs(chord().path-unit*.8)<1e-10)
})

test('borrowed ellipsoid attributes must match particle layout and count',()=>{
  const src=new StorageBufferAttribute(17,4)
  const shape={centers:new StorageBufferAttribute(17,4),radii:new StorageBufferAttribute(17,4),
    rotations:new StorageBufferAttribute(17,4)}
  for(const bad of [new StorageBufferAttribute(16,4),new StorageBufferAttribute(17,3),
    new StorageBufferAttribute(new Uint32Array(68),4)])for(const key of Object.keys(shape)){
      assert.throws(()=>createParticleRenderer(src,{ellipsoids:{...shape,[key]:bad}}),RangeError)
    }
  const air=new StorageBufferAttribute(17,1)
  let releases=0
  for(const item of [src,...Object.values(shape),air])item.addEventListener('dispose',()=>releases++)
  const water=createParticleRenderer(src,{ellipsoids:shape,aeration:air,microbubbles:true})
  const {renderer,calls,dispatches}=stub()
  water.render(renderer,new Scene(),new PerspectiveCamera())
  assert.equal(calls.length,5)
  assert.deepEqual(dispatches.map(passes=>passes.length),[4])
  water.dispose()
  assert.equal(releases,0)
})

test('front and thickness shaders share the selected geometry without extra targets or passes',()=>{
  const src=new StorageBufferAttribute(8,4)
  const renderer=new WebGPURenderer({canvas:{width:640,height:360} as HTMLCanvasElement})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{hasFeature:()=>false,_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const shape={centers:new StorageBufferAttribute(8,4),radii:new StorageBufferAttribute(8,4),
    rotations:new StorageBufferAttribute(8,4)}
  const scene=new Scene(),camera=new PerspectiveCamera()
  for(const ellipsoids of [shape,undefined]){
    const water=createParticleRenderer(src,{ellipsoids})
    const mock=stub()
    water.render(mock.renderer,scene,camera)
    assert.equal(mock.calls.length,4)
    assert.equal(new Set(mock.calls.flatMap(c=>c.dst?[c.dst]:[])).size,3)
    assert.deepEqual(mock.dispatches.map(passes=>passes.length),[4])
    for(const pass of [1,2]){
      const mesh=mock.calls[pass].mesh!
      const builder=new WGSLNodeBuilder(mesh,renderer) as WGSLNodeBuilder&{build():void;vertexShader:string;fragmentShader:string}
      builder.scene=scene;builder.camera=camera
      builder.build()
      assert.ok(builder.vertexShader.includes(ellipsoids?'fn ellipsoidCorner':'fn particleCorner'))
      assert.ok(builder.fragmentShader.includes(ellipsoids?'fn ellipsoidHit':'fn particleHit'))
      assert.equal(builder.fragmentShader.includes('fn particleChurn'),pass===2)
      assert.equal(builder.vertexShader.includes('fn particleViewAxis'),!!ellipsoids)
    }
    water.dispose()
  }
})
