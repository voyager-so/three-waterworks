import {test} from 'node:test'
import assert from 'node:assert/strict'
import {type BufferGeometry, InstancedBufferGeometry, Mesh, Scene} from 'three/webgpu'
import {float} from 'three/tsl'
import {createDiveReef} from '../demo/reef'

test('reef preserves the dive lane and releases the coral, kelp and shoal resources',()=>{
  const scene=new Scene()
  const reef=createDiveReef(scene,()=>float(1))
  let released=0
  assert.equal(scene.children.length,4)
  for(const mesh of scene.children){
    assert.ok(mesh instanceof Mesh)
    const g:BufferGeometry=mesh.geometry
    for(const attr of Object.values(g.attributes)){
      assert.ok(attr.array.every(Number.isFinite))
      if(g instanceof InstancedBufferGeometry&&'isInstancedBufferAttribute' in attr){
        assert.equal(attr.count,g.instanceCount)
      }else{
        assert.equal(attr.count,g.attributes.position.count)
      }
    }
    g.addEventListener('dispose',()=>released++)
    mesh.material.addEventListener('dispose',()=>released++)
  }
  for(let x=-2;x<=2;x+=.25)for(let z=-12;z<=12;z+=.25)
    assert.ok(reef.cameraFloor(x,z)<-5)
  reef.update(1)
  reef.update(0)
  assert.throws(()=>reef.update(NaN),RangeError)
  reef.dispose()
  reef.dispose()
  assert.equal(released,8)
  assert.equal(scene.children.length,0)
  assert.throws(()=>reef.update(2),/disposed/)
})
