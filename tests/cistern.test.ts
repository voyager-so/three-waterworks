import test from 'node:test'
import assert from 'node:assert/strict'
import {Mesh,Raycaster,Scene,Vector3} from 'three/webgpu'
import {float} from 'three/tsl'
import {createCistern} from '../demo/cistern'

test('mosaic and architecture agree with the refracting volume and skylight',()=>{
  const scene=new Scene()
  const bath=createCistern(scene,()=>float(1))
  const land=scene.getObjectByName('Cistern gallery'),bed=scene.getObjectByName('Bath mosaic')
  assert.ok(land instanceof Mesh&&bed instanceof Mesh)
  bed.geometry.computeBoundingBox()
  const {min,max}=bed.geometry.boundingBox!
  assert.ok(Math.abs(min.y+1.8)<1e-6)
  assert.equal(min.x,-6)
  assert.equal(max.x,6)
  assert.equal(min.z,-9)
  assert.equal(max.z,9)
  const p=land.geometry.getAttribute('position')
  for(let i=0;i<p.count;i++){
    assert.ok(Number.isFinite(p.getX(i)+p.getY(i)+p.getZ(i)))
    if(Math.abs(p.getX(i))<3 && Math.abs(p.getZ(i))<8)assert.ok(p.getY(i)>4.8)
  }
  const ray=new Raycaster(new Vector3(),new Vector3(-.42,.86,-.29).normalize())
  assert.equal(ray.intersectObject(land).length,0)
  ray.ray.origin.set(-4.9,0,0)
  assert.ok(ray.intersectObject(land).length>0)
  let released=0
  for(const obj of [bed,land]){
    obj.geometry.addEventListener('dispose',()=>released++)
    obj.material.addEventListener('dispose',()=>released++)
  }
  bath.update(4.25)
  bath.dispose()
  assert.equal(released,4)
  assert.equal(scene.children.length,0)
})
