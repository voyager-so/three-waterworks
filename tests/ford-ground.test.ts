import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Mesh, PlaneGeometry, Scene, StorageBufferAttribute } from 'three/webgpu'
import { float } from 'three/tsl'
import { fordBed, fordGrid } from '../demo/ford-bed'
import { createFordGround } from '../demo/ford-ground'

test('ford has a clear lane and borrows the exact solver grid and film',()=>{
  const {width,height,dx}=fordGrid
  const bed=new PlaneGeometry(dx*(width-1),dx*(height-1),width-1,height-1).rotateX(-Math.PI/2)
  const wet=new StorageBufferAttribute(width*height,1)
  const scene=new Scene()
  const ground=createFordGround(scene,bed,wet,()=>float(1))
  assert.equal(scene.children.length,2)
  const gravel=scene.getObjectByName('Ford gravel')
  const plants=scene.getObjectByName('Alpine verge')
  assert.ok(gravel instanceof Mesh && plants instanceof Mesh)
  assert.equal(gravel.geometry,bed)
  const p=plants.geometry.attributes.position
  assert.ok(p.count<150000)
  let rocks=0,grass=0
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),z=p.getZ(i)
    const rise=p.getY(i)-fordBed(x,z)
    assert.ok(Number.isFinite(rise))
    if(Math.abs(z)<3){
      assert.ok(rise<.03)
      if(rise>0)rocks++
    }else if(rise>.2)grass++
  }
  assert.ok(rocks>100&&grass>100)
  let releases=0
  for(const item of [gravel.material,plants.geometry,plants.material])
    item.addEventListener('dispose',()=>releases++)
  let borrowed=0
  bed.addEventListener('dispose',()=>borrowed++)
  wet.addEventListener('dispose',()=>borrowed++)
  ground.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(releases,3)
  assert.equal(borrowed,0)
  bed.dispose()
  wet.dispose()
})

test('misaligned wetness is rejected before adding the ground',()=>{
  const scene=new Scene(),geometry=new PlaneGeometry()
  for(const film of [new StorageBufferAttribute(3,1),new StorageBufferAttribute(4,2)]){
    assert.throws(()=>createFordGround(scene,geometry,film,()=>float(1)),RangeError)
    assert.equal(scene.children.length,0)
    film.dispose()
  }
  geometry.dispose()
})
