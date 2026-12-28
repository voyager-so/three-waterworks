import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Mesh,Raycaster,Scene,Vector3} from 'three/webgpu'
import {createNightInlet} from '../demo/night-inlet'

test('inlet keeps the paddling radius and moonlit channel clear',()=>{
  const scene=new Scene(),inlet=createNightInlet(scene)
  const axis=new Vector3(-.55,0,-.74).normalize()
  const side=new Vector3(-axis.z,0,axis.x)
  const coast=scene.getObjectByName('Volcanic inlet')
  assert.ok(coast instanceof Mesh)
  const pos=coast.geometry.attributes.position
  assert.ok(pos.count/3<85000)
  for(let i=0;i<pos.count;i++){
    const r=Math.hypot(pos.getX(i),pos.getZ(i))
    assert.ok(r>26&&r<241&&Number.isFinite(pos.getY(i)))
  }
  for(const offset of [-14,-7,0,7,14]){
    const eye=side.clone().multiplyScalar(offset)
    eye.y=1
    for(const direction of [axis,new Vector3(-.55,.36,-.74).normalize()]){
      const hits=new Raycaster(eye,direction).intersectObjects(scene.children)
      assert.equal(hits.length,0,'moon channel blocked at '+offset)
    }
  }
  for(const sign of [-1,1]){
    const camera=new Vector3(0,1,0)
    const direction=axis.clone().addScaledVector(side,.48*sign).normalize()
    assert.ok(new Raycaster(camera,direction).intersectObject(coast).length)
  }
  inlet.dispose()
})

test('shore and lantern batches release all geometry and materials',()=>{
  const scene=new Scene(),inlet=createNightInlet(scene)
  assert.equal(scene.children.length,2)
  let count=0
  for(const mesh of scene.children){
    assert.ok(mesh instanceof Mesh)
    mesh.material.addEventListener('dispose',()=>count++)
    mesh.geometry.addEventListener('dispose',()=>count++)
  }
  inlet.dispose()
  assert.equal(count,4)
  assert.equal(scene.children.length,0)
})
