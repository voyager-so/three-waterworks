import { makeTestRenderer, testRenderer as renderer } from './frame-fixtures'

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {fullResolution} from '../demo/dive-quality'
import {splitEye,splitRig} from '../demo/dive-split'
import {diveFocus,shelfShadow} from '../demo/dive-light'
import { BufferGeometry, DoubleSide, Float32BufferAttribute, PerspectiveCamera, Scene } from 'three/webgpu'
import { createDive } from '../demo/dive'

test('a dive can pass beneath the surface without penetrating the central channel',()=>{
  const scene=new Scene()
  const dive=createDive(scene,true)
  assert.equal(dive.ocean!.mesh.material.side,DoubleSide)
  for(let i=0;i<=120;i++){
    const t=i*Math.PI/30
    const x=1.54*Math.sin(t),y=-1.3+3.65*Math.cos(t),z=10*Math.cos(.5*t)
    assert.ok(dive.cameraFloor(x,z)<y)
  }
  dive.update(renderer,0,false,1,1)
  dive.dispose()
  assert.equal(scene.children.length,0)
})

test('shelf depth keeps the first sunward surface regardless of winding or submission order',()=>{
  const shadow=shelfShadow(80)
  const shelf=(y:number)=>[-12,y,-12,12,y,-12,0,y,12]
  const geometry=new BufferGeometry()
  const near=shelf(-2),far=shelf(-5)
  const reverse=[...near.slice(3,6),...near.slice(0,3),...near.slice(6)]
  for(const vertices of [[...far,...near],[...reverse,...far]]){
    assert.ok(shadow.map.image.data)
    shadow.map.image.data.fill(0)
    geometry.setAttribute('position',new Float32BufferAttribute(vertices,3))
    shadow.bake(geometry)
    assert.equal(shadow.map.image.data[40*80+40],204)
    assert.equal(shadow.map.image.data[0],0)
  }
  shadow.map.dispose()
  geometry.dispose()
})

test('the split lens follows a displaced grid vertex and the crossing clears both sides',()=>{
  const scene=new Scene(),camera=new PerspectiveCamera(46,16/9,.05,1100)
  const height=(x:number,z:number)=>.17*Math.sin(x+z)
  const rig=splitRig(scene,height,false)
  const hull=scene.getObjectByName('Inshore trawler')!
  const start=hull.position.clone()
  rig.visible(true)
  let transitions=0,under=true
  for(let i=0;i<300;i++){
    const t=i/60
    const lens=rig.place(camera,t)
    assert.ok(Math.abs(lens.position.z-lens.near-6)<1e-9)
    assert.equal(lens.position.y,height(0,6))
    const eye=splitEye(t,height,true)
    const wet=eye.y<height(0,6)
    if(wet!==under)transitions++
    under=wet
  }
  assert.equal(transitions,2)
  assert.ok(hull.position.distanceTo(start)>.1)
  assert.equal(camera.fov,46)
  rig.dispose()
  assert.equal(scene.children.length,0)
})

test('extra light passes are reserved for reflection-enabled native resolution',()=>{
  const native={width:1920,clientWidth:1920} as HTMLCanvasElement
  assert.equal(fullResolution(false,native),false)
  assert.equal(fullResolution(true,native),true)
  native.width=1843
  assert.equal(fullResolution(true,native),false)
})

test('the swell view keeps the lens wet edge in frame and moves the shadow with the keel',()=>{
  const scene=new Scene(),camera=new PerspectiveCamera(46,16/9,.05,1100)
  const rig=splitRig(scene,()=>0,false,true)
  const boat=scene.getObjectByName('Inshore trawler')!
  rig.visible(true)
  let low=Infinity,high=-Infinity
  for(let i=0;i<=300;i++){
    const t=i/60,lens=rig.place(camera,t)
    lens.updateMatrixWorld()
    const y=boat.position.clone().set(0,0,6).project(lens).y
    low=Math.min(low,y)
    high=Math.max(high,y)
    assert.ok(Math.abs(y)<.4)
    assert.equal(lens.position.y,rig.eye(t).y)
    assert.ok(Math.abs(.55-boat.position.y-.655)<1e-6)
    assert.ok(Math.hypot(rig.hull.x-boat.position.x,rig.hull.y-boat.position.z)<.3)
    assert.ok(Math.abs(Math.hypot(rig.hull.z,rig.hull.w)-1.925)<1e-6)
  }
  assert.ok(low<-.2&&high>.2)
  rig.visible(false)
  assert.ok(rig.hull.x>40)
  rig.dispose()
})

test('short-wave focusing runs after ripple synthesis and releases the projector',()=>{
  const calls:number[]=[]
  const device=makeTestRenderer(nodes=>{calls.push(Array.isArray(nodes)?nodes.length:1)})
  const focus=diveFocus(p=>p.y)
  focus.update(device,1)
  assert.ok(calls[0]>2)
  assert.equal(calls[1],2)
  focus.dispose()
  assert.throws(()=>focus.update(device,2),/disposed/)
})
