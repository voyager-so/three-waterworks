import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Mesh, Scene } from 'three/webgpu'
import { createScenery } from '../demo/scenery'
import { createLaunch } from '../demo/assets-launch'

test('launch panes surround the high quality helm and keep depth writes off',()=>{
  for(const high of [false,true]){
    const {boat,finish,dispose}=createLaunch('sunset',undefined,high)
    const glass=boat.children.find(o=>o instanceof Mesh&&o.material.transparent)
    assert.equal(!!glass,high)
    if(glass instanceof Mesh){
      assert.equal(glass.material.depthWrite,false)
      assert.equal(glass.material.colorNode,finish.colorNode)
      const helm=boat.children.find(o=>o instanceof Mesh&&o.material===finish&&o.position.z===0)
      assert.ok(helm instanceof Mesh)
      const head=new Box3().setFromObject(helm).max.y
      const frame=new Box3().setFromObject(glass)
      assert.ok(frame.min.y<head&&head<frame.max.y)
    }
    dispose()
  }
})

test('launch footprint, outboard steering and mast clearance over a storm circuit',()=>{
  const scene=new Scene()
  const coast=createScenery(scene,'storm')
  const boat=scene.getObjectByName('Coastal launch')
  assert.ok(boat instanceof Mesh)
  const box=new Box3().setFromObject(boat)
  assert.ok(box.max.z<=2.321 && box.min.z>=-2.451)
  assert.ok(box.max.x<=.761 && box.min.x>=-.761)
  assert.ok(box.min.y<0 && box.max.y>1.84)
  const motor=boat.getObjectByName('Port outboard')!
  const released=new Set<unknown>()
  let count=0
  scene.traverse(obj=>{
    if(!(obj instanceof Mesh))return
    for(const asset of [obj.geometry,obj.material]){
      if(released.has(asset))continue
      released.add(asset)
      asset.addEventListener('dispose',()=>count++)
    }
  })
  coast.update(0)
  const initial=motor.rotation.y
  let steering=0,room=Infinity
  for(let i=0;i<201;i++){
    const {x,z}=coast.update(i*.044)
    steering=Math.max(steering,Math.abs(initial-motor.rotation.y))
    room=Math.min(room,coast.cameraFloor(x,z)-box.setFromObject(boat,true).max.y)
  }
  assert.ok(steering>.03)
  assert.ok(room>.1,'Camera margin '+room)
  coast.update(0)
  assert.equal(motor.rotation.y,initial)
  coast.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(count,released.size)
})
