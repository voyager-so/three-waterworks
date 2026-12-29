import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Mesh, Scene, StorageBufferAttribute, type WebGPURenderer } from 'three/webgpu'
import { float } from 'three/tsl'
import { cargoManifest, marketGoods } from '../demo/flotsam-model'
import { createFlotsam } from '../demo/flotsam'
import { townFootprints } from '../demo/town-layout'

test('cargo starts clear of the floodgate, walking route, curbs, and other items',()=>{
  const items=cargoManifest()
  assert.deepEqual(items,cargoManifest())
  assert.equal(items.filter(x=>x.kind==='chair').length,8)
  assert.equal(items.filter(x=>x.kind==='cloth').length,4)
  assert.deepEqual(cargoManifest(false),items.slice(0,-12))
  assert.equal(items.filter(x=>x.kind==='fruit').length,40)
  for(const [i,{x,z,radius}] of items.entries()){
    assert.ok(Math.abs(x)-radius>2.25&&z-radius> -17)
    assert.ok(Math.abs(x)+radius<(z>=9&&z<=17?8.5:5.3))
    for(const f of townFootprints){
      assert.ok(x+radius<f.minX||x-radius>f.maxX||z+radius<f.minZ||z-radius>f.maxZ)
    }
    for(const other of items.slice(0,i)){
      assert.ok(Math.hypot(x-other.x,z-other.z)>radius+other.radius)
    }
  }
})

test('each cargo batch stays inside its collision envelope and starts on the bed',()=>{
  const items=cargoManifest()
  const {cargo,shadow}=marketGoods(items)
  const p=cargo.attributes.position,id=cargo.attributes.cargo
  assert.equal(p.count,id.count)
  assert.equal(shadow.attributes.position.count,6*items.length)
  const floor=items.map(()=>Infinity)
  for(let i=0;i<p.count;i++){
    const k=id.getX(i)
    floor[k]=Math.min(floor[k],p.getY(i))
    assert.ok(Math.hypot(p.getX(i),p.getZ(i))<=items[k].radius)
  }
  assert.ok(floor.every(y=>Math.abs(y)<1e-5))
  cargo.dispose()
  shadow.dispose()
})

test('two flotsam batches share one fixed-step solver and leave the river buffer alive',()=>{
  const scene=new Scene()
  const state=new StorageBufferAttribute(192*288,4)
  let releases=0,ticks=0
  const renderer={hasInitialized:()=>true,compute(){ticks++}} as unknown as WebGPURenderer
  state.addEventListener('dispose',()=>releases++)
  const props=createFlotsam(scene,state,()=>float(1),{
    width:192,height:288,dx:1/6,sluice:{row:30,left:0,right:0},
  })
  assert.equal(scene.children.length,2)
  for(const mesh of scene.children){
    assert.ok(mesh instanceof Mesh&&!Array.isArray(mesh.material))
    mesh.geometry.addEventListener('dispose',()=>releases++)
    mesh.material.addEventListener('dispose',()=>releases++)
  }
  props.setSluice(-5.3,5.3)
  props.step(renderer,1/120)
  assert.equal(ticks,0)
  props.step(renderer,1/120)
  assert.equal(ticks,1)
  props.dispose()
  props.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(releases,4)
  assert.throws(()=>props.step(renderer,1/60),/disposed/)
  state.dispose()
  assert.equal(releases,5)
})
