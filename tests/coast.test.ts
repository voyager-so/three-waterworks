import {test} from 'node:test'
import assert from 'node:assert/strict'
import {BoxGeometry,Mesh,MeshBasicMaterial,Scene,Vector3,type WebGPURenderer} from 'three/webgpu'
import {createCoast} from '../src'
import {coastField} from '../src/coast/field'

test('coast samples both ends of the beach and starts at still water',()=>{
  for(const quality of ['full','low'] as const){
    const field=coastField((x,z)=>z/16+x/32,{quality})
    const {size,dx,state}=field
    assert.equal(dx*(size-1),64)
    assert.deepEqual(Array.from(state.array.slice(0,4)),[3,0,0,-3])
    assert.deepEqual(Array.from(state.array.slice(-4)),[0,0,0,3])
    assert.throws(()=>field.step({} as WebGPURenderer,-1),RangeError)
    field.dispose();field.dispose()
    assert.throws(()=>field.splash(1,2),/disposed/)
  }
})

test('coast uses the mesh world transform and caps depth offshore',()=>{
  const island=new Mesh(new BoxGeometry(2,4,2),new MeshBasicMaterial())
  island.position.set(-4,-1,2)
  const field=coastField(island)
  const {size,dx,state}=field
  const i=4*(28+34*size)/dx
  assert.equal(state.array[i],0)
  assert.equal(state.array[i+3],1)
  assert.equal(state.array[0],Math.fround(3.2))
  field.dispose()
  island.geometry.dispose();island.material.dispose()
})

test('coast rejects nonfinite terrain and excessive forcing',()=>{
  assert.throws(()=>coastField(()=>NaN),RangeError)
  assert.throws(()=>coastField(()=>0,{swellScale:2}),RangeError)
})

test('public coast owns its draws, shares lighting and steps in fixed pairs',async()=>{
  const scene=new Scene(),direction=new Vector3(0,3,4)
  const coast=createCoast(scene,()=>-2,{quality:'low',lighting:{sun:{direction}}})
  assert.deepEqual(scene.children,[coast.mesh,coast.spray])
  assert.deepEqual(direction.toArray(),[0,3,4])
  assert.ok(coast.sun.value.distanceTo(new Vector3(0,.6,.8))<1e-6)
  const renderer={hasInitialized:()=>true,compute(){}} as unknown as WebGPURenderer
  coast.step(renderer,1/120)
  assert.equal(coast.time,0)
  coast.step(renderer,1/120)
  assert.equal(coast.time,1/60)
  coast.step(renderer,1)
  assert.equal(coast.time,4/60)
  coast.update(renderer,12,{spray:false,foam:.8})
  assert.equal(coast.time,4/60)
  assert.equal(coast.spray.visible,false)
  assert.equal(coast.foam.value,.8)
  await assert.rejects(coast.sample(renderer,Array(65).fill({x:0,z:0})),/capacity/)
  assert.throws(()=>coast.step({...renderer} as WebGPURenderer,0),/same initialized/)
  coast.dispose();coast.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>coast.step(renderer,0),/disposed/)
})

test('larger coast preserves resolution, world coordinates and borrowed wave ownership',()=>{
  const terrain=(x:number,z:number)=>z/24+x/48
  for(const span of [NaN,32,64.5,193])assert.throws(()=>coastField(terrain,{span}),/span/)
  const owner=coastField(terrain,{quality:'low',spectrum:{size:128}})
  const waves=owner.waves!
  const field=coastField(terrain,{quality:'low',span:96,spectrum:waves})
  assert.equal(field.size,289)
  assert.equal(field.dx,1/3)
  assert.equal(field.state.array[3],-3)
  assert.equal(field.state.array.at(-1),3)
  assert.equal(field.waves,waves)
  const renderer={hasInitialized:()=>true,compute(){}} as unknown as WebGPURenderer
  field.step(renderer,1/60)
  field.dispose()
  waves.update(renderer,2)
  owner.dispose()
  assert.throws(()=>waves.update(renderer,3),/disposed/)
})

test('the original two-argument coast setup still accepts terrain and swell',()=>{
  const scene=new Scene()
  const coast=createCoast(scene,{terrain:()=>-1,swell:0})
  assert.equal(coast.span,64)
  assert.ok(scene.getObjectByName('Coastal rollers'))
  coast.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>createCoast(scene,{terrain:()=>-1,swell:2}),/sea state/)
})
