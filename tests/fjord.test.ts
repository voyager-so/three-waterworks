import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Mesh,Raycaster,Scene,Vector3} from 'three/webgpu'
import {createFjord} from '../demo/fjord.js'

test('fjord leaves the ice field and the low sun clear and releases both batches',()=>{
  const scene=new Scene(),fjord=createFjord(scene)
  assert.equal(scene.children.length,2)
  let triangles=0,releases=0
  for(const object of scene.children){
    assert.ok(object instanceof Mesh)
    const {position:p,color:c}=object.geometry.attributes
    assert.ok(p.array.every(Number.isFinite))
    assert.ok(c.array.every(Number.isFinite))
    triangles+=p.count/3
    // A disjoint X or Z projection is sufficient to exclude the full triangle.
    for(let i=0;i<p.count;i+=3){
      const left=Math.min(p.getX(i),p.getX(i+1),p.getX(i+2))
      const right=Math.max(p.getX(i),p.getX(i+1),p.getX(i+2))
      const far=Math.min(p.getZ(i),p.getZ(i+1),p.getZ(i+2))
      const near=Math.max(p.getZ(i),p.getZ(i+1),p.getZ(i+2))
      if(left<=32&&right>=-32&&far<=32&&near>=-32)assert.fail('Triangle inside pack at '+i)
    }
    object.geometry.addEventListener('dispose',()=>releases++)
    object.material.addEventListener('dispose',()=>releases++)
  }
  assert.ok(triangles<100000)
  assert.ok(fjord.cameraFloor(8,12)<4)
  assert.ok(fjord.cameraFloor(0,0)<1)
  const eye=new Vector3(8,4,12)
  const sun=new Raycaster(eye,new Vector3(-.69,.27,-.66).normalize(),0,680)
  assert.equal(sun.intersectObjects(scene.children).length,0)
  const face=new Raycaster(eye,new Vector3(-3,5,-53).sub(eye).normalize(),0,78)
  assert.equal(face.intersectObjects(scene.children)[0]?.object.name,'Calving face')
  fjord.dispose()
  fjord.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(releases,4)
})
