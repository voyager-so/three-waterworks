import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  Color, Mesh, PerspectiveCamera, RenderTarget, RGBAFormat, Scene, StorageBufferAttribute,
  Vector2, Vector3, WebGPUCoordinateSystem, type ComputeNode, type WebGPURenderer,
} from 'three/webgpu'
import { createGridField } from '../src/particles/flip'
import { createParticleField } from '../src/particles/field'
import { createParticleRenderer } from '../src/particles/renderer'

function stub(){
  const size=new Vector2(640,360)
  const clear=new Color(.25,.3,.56)
  const initial=clear.clone(),mrt={}
  let alpha=.7,target:RenderTarget|null=null,attachments:unknown=mrt,depth=.75
  const calls:{dst:RenderTarget|null,mesh:Mesh|undefined}[]=[]
  const dispatches:{passes:ComputeNode[],size:number[],afterDraw:number}[]=[]
  let fail=0
  const mock={
    coordinateSystem:WebGPUCoordinateSystem,hasInitialized:()=>true,
    autoClear:false,autoClearDepth:false,autoClearColor:false,
    getRenderTarget:()=>target,
    getDrawingBufferSize:(v:Vector2)=>v.copy(size),
    getMRT:()=>attachments,setMRT:(value:unknown)=>{attachments=value},
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,
    getClearAlpha:()=>alpha,
    getClearColor:(color:Color)=>color.copy(clear),
    setClearColor:(color:Color|number,a:number)=>{clear.set(color);alpha=a},
    getClearDepth:()=>depth,setClearDepth:(value:number)=>{depth=value},
    setRenderTarget:(dst:RenderTarget|null)=>{target=dst},
    render(obj:Scene|Mesh){
      calls.push({dst:target,mesh:obj instanceof Mesh?obj:obj.children[0] as Mesh})
      if(fail===calls.length+dispatches.length)throw Error('injected failure')
    },
    compute(passes:ComputeNode[],size:number[]){
      dispatches.push({passes,size,afterDraw:calls.length})
      if(fail===calls.length+dispatches.length)throw Error('injected failure')
    },
  }
  function restored(){
    assert.equal(attachments,mrt)
    assert.equal(alpha,.7)
    assert.equal(depth,.75)
    assert.ok(initial.equals(clear))
    assert.equal(target,null)
    assert.equal(mock.autoClear,false)
    assert.equal(mock.autoClearDepth,false)
    assert.equal(mock.autoClearColor,false)
  }
  return {renderer:mock as unknown as WebGPURenderer,calls,dispatches,restored,size,failAt:(i:number)=>{fail=i}}
}
test('particle renderer rejects invalid attributes, spacing, sun and camera projection',()=>{
  const src=new StorageBufferAttribute(20,4)
  for(const invalid of [new StorageBufferAttribute(0,4),new StorageBufferAttribute(1,3),
    new StorageBufferAttribute(new Uint32Array(4),4)])
    assert.throws(()=>createParticleRenderer(invalid),RangeError)
  for(const spacing of [-1,0,Infinity,NaN])assert.throws(()=>createParticleRenderer(src,{spacing}),RangeError)
  for(const velocities of [new StorageBufferAttribute(19,4),new StorageBufferAttribute(20,3),
    new StorageBufferAttribute(new Uint32Array(80),4)])
    assert.throws(()=>createParticleRenderer(src,{velocities}),RangeError)
  assert.throws(()=>createParticleRenderer(src,{sun:new Vector3()}),RangeError)
  const water=createParticleRenderer(src)
  const {renderer,calls}=stub()
  for(const camera of [new PerspectiveCamera(0),new PerspectiveCamera(60,1,0,10),new PerspectiveCamera(60,0)]){
    assert.throws(()=>water.render(renderer,new Scene(),camera),RangeError)
  }
  renderer.hasInitialized=()=>false
  assert.throws(()=>water.render(renderer,new Scene(),new PerspectiveCamera()),/Initialize/)
  assert.equal(calls.length,0)
  water.dispose()
})
test('particle renderer resizes, bounds working set, releases targets and borrows scene and positions',()=>{
  const {renderer,calls,dispatches,restored,size}=stub()
  const scene=new Scene(),camera=new PerspectiveCamera()
  const src=new StorageBufferAttribute(2048,4)
  let release=0,materials=0,geometries=0,targets=0,kernels=0
  src.addEventListener('dispose',()=>release++)
  const water=createParticleRenderer(src)
  camera.layers.set(7)
  water.render(renderer,scene,camera)
  restored()
  for(const i of [1,2])assert.ok(calls[i].mesh!.layers.test(camera.layers))
  assert.equal(calls.length,4)
  assert.equal(calls[0].dst?.width,640)
  assert.equal(calls[1].dst?.depthBuffer,true)
  assert.equal(calls[2].dst?.depthBuffer,false)
  assert.equal(calls[3].dst,null)
  assert.equal(dispatches.length,1)
  assert.equal(dispatches[0].afterDraw,3)
  assert.deepEqual(dispatches[0].size,[80,45,1])
  assert.deepEqual(dispatches[0].passes.map(pass=>pass.name),[
    'Relax particle depth 1 X','Relax particle depth 1 Y','Relax particle depth 2 X','Relax particle depth 2 Y',
  ])
  const storage=new Set(calls.flatMap(c=>c.dst?[c.dst]:[]))
  assert.equal(storage.size,3)
  size.set(0,0)
  water.render(renderer,scene,camera)
  assert.equal(calls.length,4)
  assert.equal(dispatches.length,1)
  size.set(3200,2400)
  water.render(renderer,scene,camera)
  restored()
  for(const rt of storage){
    assert.ok(rt.width<=4096&&rt.width*rt.height<=4194304)
    rt.addEventListener('dispose',()=>targets++)
  }
  const resized=calls[4].dst!
  assert.deepEqual(dispatches[1].size,[Math.ceil(resized.width/8),Math.ceil(resized.height/8),1])
  assert.equal(dispatches[1].passes,dispatches[0].passes)
  for(const pass of dispatches[0].passes)pass.addEventListener('dispose',()=>kernels++)
  for(const {mesh} of calls.slice(1,4)){
    if(mesh&&!Array.isArray(mesh.material))mesh.material.addEventListener('dispose',()=>materials++)
  }
  calls[1].mesh!.geometry.addEventListener('dispose',()=>geometries++)
  water.dispose()
  water.dispose()
  assert.deepEqual([targets,geometries,materials,kernels,release],[3,1,3,4,0])
  assert.equal(scene.children.length,0)
  assert.throws(()=>water.render(renderer,scene,camera),/disposed/)
})
test('particle rendering restores state after interrupted passes',()=>{
  for(const pass of [1,2,3,4,5]){
    const {renderer,restored,failAt}=stub()
    failAt(pass)
    const water=createParticleRenderer(new StorageBufferAttribute(12,4))
    assert.throws(()=>water.render(renderer,new Scene(),new PerspectiveCamera()),/injected failure/)
    restored()
    water.dispose()
  }
})

test('aeration borrows one float per particle and uses half resolution for integration only',()=>{
  const src=new StorageBufferAttribute(12,4)
  for(const invalid of [new StorageBufferAttribute(13,1),new StorageBufferAttribute(12,2),
    new StorageBufferAttribute(new Uint32Array(12),1)])
    assert.throws(()=>createParticleRenderer(src,{aeration:invalid}),RangeError)
  const aeration=new StorageBufferAttribute(12,1)
  let released=0
  aeration.addEventListener('dispose',()=>released++)
  const {renderer,size,calls,dispatches,restored}=stub()
  size.set(799,451)
  const water=createParticleRenderer(src,{aeration})
  water.render(renderer,new Scene(),new PerspectiveCamera())
  for(const [i,{dst}] of calls.entries()){
    if(dst)assert.deepEqual([dst.width,dst.height],i===2?[400,226]:[799,451])
  }
  assert.deepEqual(dispatches[0].size,[100,57,1])
  restored()
  water.dispose()
  assert.equal(released,0)
})

test('microbubbles opt into one full-resolution, additive draw with borrowed air',()=>{
  const src=new StorageBufferAttribute(153,4)
  const gas=new StorageBufferAttribute(153,1)
  let retired=0
  src.addEventListener('dispose',()=>retired++)
  gas.addEventListener('dispose',()=>retired++)
  for(const [microbubbles,aeration] of [[true,gas],[true,undefined],[false,gas]] as const){
    const water=createParticleRenderer(src,{microbubbles,aeration})
    const {renderer,calls,dispatches,restored,size}=stub()
    const camera=new PerspectiveCamera()
    camera.layers.set(4)
    size.set(791,453)
    water.render(renderer,new Scene(),camera)
    restored()
    const active=!!(microbubbles&&aeration)
    assert.equal(calls.length,active?5:4)
    assert.equal(dispatches.length,1)
    let releases=0
    if(active){
      const {mesh,dst}=calls[3]
      assert.ok(mesh&&dst)
      assert.ok(mesh.layers.test(camera.layers))
      assert.equal(dst.width,791)
      assert.equal(dst.height,453)
      assert.equal(dst.depthBuffer,false)
      assert.ok('instanceCount' in mesh.geometry)
      assert.equal(mesh.geometry.instanceCount,src.count*3)
      assert.ok(!Array.isArray(mesh.material))
      assert.equal(mesh.material.depthWrite,false)
      assert.equal(mesh.material.depthTest,false)
      mesh.material.addEventListener('dispose',()=>releases++)
      mesh.geometry.addEventListener('dispose',()=>releases++)
      dst.addEventListener('dispose',()=>releases++)
    }
    water.dispose()
    water.dispose()
    assert.equal(releases,active?3:0)
    assert.equal(retired,0)
  }
})

test('glass spray and depth resolution follow the solver even at identical spacing',()=>{
  const domain={min:[-1,0,-1] as const,max:[1,2,1] as const}
  const options={domain,spacing:.1,aeration:true,impactor:false}
  for(const grid of [false,true]){
    const field=grid?createGridField(options):createParticleField(options)
    const water=createParticleRenderer(field.positions,{glass:domain,spacing:field.spacing,
      microbubbles:'spray',velocities:field.velocities,aeration:field.aeration})
    try{
      const {renderer,calls,size}=stub()
      size.set(1920,1080)
      water.render(renderer,new Scene(),new PerspectiveCamera())
      assert.equal(calls[1].dst?.width,grid?1280:1920)
      const geometry=calls[3].mesh?.geometry
      assert.ok(geometry&&'instanceCount' in geometry)
      assert.equal(geometry.instanceCount,field.count*(grid?1:3))
    }finally{water.dispose();field.dispose()}
  }
})

test('the illumination can move without rebuilding the screen-space fluid',()=>{
  const fluid=createParticleRenderer(new StorageBufferAttribute(20,4))
  const sun=new Vector3(1,2,3)
  fluid.setSun(sun)
  assert.deepEqual(sun.toArray(),[1,2,3])
  assert.throws(()=>fluid.setSun(new Vector3()),RangeError)
  assert.throws(()=>fluid.setSun(new Vector3(1,NaN,0)),RangeError)
  fluid.dispose()
  assert.throws(()=>fluid.setSun(sun),/disposed/)
})

test('traced particle refraction reuses the composite and all render targets',()=>{
  const src=new StorageBufferAttribute(128,4)
  const air=new StorageBufferAttribute(128,1)
  for(const microbubbles of [false,true]){
    const {renderer,calls,dispatches,restored}=stub()
    const water=createParticleRenderer(src,{aeration:air,microbubbles,tracedRefraction:true})
    water.render(renderer,new Scene(),new PerspectiveCamera())
    restored()
    assert.equal(calls.length,microbubbles?5:4)
    assert.equal(dispatches.length,1)
    assert.equal(new Set(calls.map(c=>c.dst).filter(Boolean)).size,microbubbles?4:3)
    water.dispose()
  }
  air.dispose()
  src.dispose()
})

test('glass uses ordered world bounds and shares the fluid composite',()=>{
  const src=new StorageBufferAttribute(40,4)
  const min=[2,0,-2] as const,max=[6,3,1] as const
  for(const bad of [min,[4,3,NaN] as const,[4,-1,2] as const])
    assert.throws(()=>createParticleRenderer(src,{glass:{min,max:bad}}),RangeError)
  const glass={min,max,time:0}
  const water=createParticleRenderer(src,{glass,tracedRefraction:true})
  const {renderer,calls,dispatches,restored}=stub()
  const camera=new PerspectiveCamera()
  for(const t of [0,4]){
    glass.time=t
    water.render(renderer,new Scene(),camera)
    restored()
  }
  assert.equal(dispatches.length,2)
  assert.equal(calls.length,8)
  assert.equal(calls[3].mesh,calls[7].mesh)
  assert.equal(calls[2].dst!.texture.format,RGBAFormat)
  assert.equal(calls[2].dst!.width,320)
  assert.equal(dispatches[0].passes.length,4)
  water.dispose()
  src.dispose()
})

test('layered refraction restores receiver visibility even if the plate draw fails',()=>{
  const src=new StorageBufferAttribute(128,4)
  const scene=new Scene(),ball=new Mesh(),camera=new PerspectiveCamera()
  scene.add(ball)
  assert.throws(()=>createParticleRenderer(src,{submerged:ball}),/traced/)
  const water=createParticleRenderer(src,{tracedRefraction:true,submerged:ball})
  for(const visible of [true,false]){
    const {renderer,calls,failAt,restored}=stub()
    const draw=renderer.render.bind(renderer)
    const seen:boolean[]=[]
    renderer.render=(obj,view)=>{if(obj===scene)seen.push(ball.visible);draw(obj,view)}
    ball.visible=visible
    failAt(1)
    assert.throws(()=>water.render(renderer,scene,camera),/injected/)
    restored()
    assert.equal(ball.visible,visible)
    water.render(renderer,scene,camera)
    restored()
    assert.deepEqual(seen,[false,false,visible])
    assert.notEqual(calls[1].dst,calls[2].dst)
    assert.ok(calls[1].dst?.depthTexture)
  }
  water.dispose()
  assert.equal(ball.parent,scene)
})

test('glass runoff deposits once per simulation time and handles rewinding',()=>{
  const {renderer,dispatches}=stub()
  const glass={min:[0,0,0] as const,max:[3,2,1] as const,time:0,runoff:true}
  const water=createParticleRenderer(new StorageBufferAttribute(32,4),{glass})
  const scene=new Scene(),camera=new PerspectiveCamera()
  for(const t of [0,1,1,.5]){
    glass.time=t
    water.render(renderer,scene,camera)
  }
  assert.equal(dispatches.length,7)
  const passes=dispatches[0].passes
  assert.deepEqual(passes.map(p=>p.name),['Deposit wall splash','Drain glass'])
  let released=0
  for(const p of passes)p.addEventListener('dispose',()=>released++)
  water.dispose()
  assert.equal(released,2)
})
