import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Mesh,Raycaster,Scene,Triangle,Vector3} from 'three/webgpu'
import {createRiviera} from '../demo/riviera'

test('every triangle in the sailing venue clears the navigation disk',()=>{
  const scene=new Scene(),coast=createRiviera(scene)
  const mesh=scene.getObjectByName('Sailing coast')
  assert.ok(mesh instanceof Mesh)
  const {position,stone,color}=mesh.geometry.attributes
  assert.ok(position.count<215000)
  assert.equal(stone.count,position.count)
  assert.equal(color.count,position.count)
  assert.ok(position.array.every(Number.isFinite))
  const triangle=new Triangle(),center=new Vector3(),nearest=new Vector3()
  for(let i=0;i<position.count;i+=3){
    triangle.a.fromBufferAttribute(position,i).setY(0)
    triangle.b.fromBufferAttribute(position,i+1).setY(0)
    triangle.c.fromBufferAttribute(position,i+2).setY(0)
    triangle.closestPointToPoint(center,nearest)
    assert.ok(nearest.lengthSq()>37*37)
  }
  coast.dispose()
})

test('headlands frame the starting channel and teardown releases one batch',()=>{
  const scene=new Scene(),coast=createRiviera(scene)
  assert.equal(scene.children.length,1)
  const mesh=scene.children[0]
  assert.ok(mesh instanceof Mesh)
  const eye=new Vector3(7,4,-20)
  const hit=(u:number)=>new Raycaster(eye,new Vector3(-7-13*u,0,13-7*u).normalize()).intersectObject(mesh)
  assert.equal(hit(0).length,0)
  for(const side of [-1,1])assert.ok(hit(side*.51).some(p=>p.distance<140))
  let releases=0
  mesh.geometry.addEventListener('dispose',()=>releases++)
  mesh.material.addEventListener('dispose',()=>releases++)
  coast.dispose()
  assert.equal(releases,2)
  assert.equal(scene.children.length,0)
})
