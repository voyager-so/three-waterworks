import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Mesh, Raycaster, Scene, StorageBufferAttribute, Vector3 } from 'three/webgpu'
import { FLOOD_GRID } from '../demo/flood-field'
import { createTownHills } from '../demo/town-hills'

test('harbour apron meets every upstream cell centre and leaves solver state untouched',()=>{
  const scene=new Scene()
  const {width,height,dx}=FLOOD_GRID
  const buffer=new StorageBufferAttribute(width*height,4)
  const hills=createTownHills(scene,buffer)
  const water=scene.getObjectByName('Harbour approach')
  assert.ok(water instanceof Mesh)
  const pos=water.geometry.attributes.position
  for(let i=0;i<width;i++){
    const j=pos.count-width+i
    assert.ok(Math.abs(pos.getX(j)-(i+.5-width/2)*dx)<1e-6)
    assert.ok(Math.abs(pos.getZ(j)+(height-1)*dx/2)<1e-6)
  }
  assert.equal(scene.children.length,2)
  let releases=0
  buffer.addEventListener('dispose',()=>releases++)
  for(const mesh of scene.children){
    assert.ok(mesh instanceof Mesh&&!Array.isArray(mesh.material))
    mesh.material.addEventListener('dispose',()=>releases++)
    mesh.geometry.addEventListener('dispose',()=>releases++)
  }
  hills.update(2)
  hills.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(releases,4)
  buffer.dispose()
})

test('default view through the arch has a layered skyline beyond the sluice',()=>{
  const scene=new Scene()
  const {width,height}=FLOOD_GRID
  const buffer=new StorageBufferAttribute(width*height,4)
  const hills=createTownHills(scene,buffer)
  const coast=scene.getObjectByName('Terraced headlands')
  assert.ok(coast instanceof Mesh)
  const p=coast.geometry.attributes.position
  assert.ok(p.count/3<18000)
  for(let i=0;i<p.count;i++)assert.ok(p.getZ(i)<-24)
  const eye=new Vector3(2.34,3.03,-1.8)
  const samples=(x:number,y:number)=>{
    const direction=new Vector3(x,y,-19).sub(eye).normalize()
    return new Raycaster(eye,direction).intersectObject(coast)
  }
  const layers=samples(0,3.35)
  assert.ok(layers.some(hit=>hit.distance>200))
  assert.ok(layers.some(hit=>hit.distance<200))
  assert.ok(samples(-3,4.18).some(hit=>hit.distance<110))
  assert.equal(samples(0,6.43).length,0)
  hills.dispose()
  buffer.dispose()
})

test('follow camera sees the sail, stacked village and two rocky ridgelines',()=>{
  const scene=new Scene()
  const {width,height}=FLOOD_GRID
  const buffer=new StorageBufferAttribute(width*height,4)
  const hills=createTownHills(scene,buffer)
  const coast=scene.getObjectByName('Terraced headlands')
  assert.ok(coast instanceof Mesh)
  const {terrain,position,color}=coast.geometry.attributes
  assert.equal(terrain.count,position.count)
  assert.ok(position.array.every(Number.isFinite)&&color.array.every(Number.isFinite))
  const eye=new Vector3(-2.84,2.53,2.45)
  function visible(mesh:Mesh,x:number,y:number,rock:number,near:number,far:number){
    const direction=new Vector3(x,y,-19).sub(eye).normalize()
    const hit=new Raycaster(eye,direction).intersectObject(mesh)[0]
    assert.ok(hit?.face&&hit.distance>near&&hit.distance<far)
    assert.equal(terrain.getX(hit.face.a),rock)
  }
  visible(coast,-3.5,3.45,0,60,66)
  visible(coast,1,3.45,0,90,100)
  visible(coast,1,4.2,0,100,115)
  visible(coast,-2,3.45,1,145,190)
  visible(coast,-2,4.2,1,275,350)
  hills.dispose()
  buffer.dispose()
})
