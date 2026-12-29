import {test} from 'node:test'
import assert from 'node:assert/strict'
import {type BufferGeometry, InstancedBufferGeometry, Mesh, Scene} from 'three/webgpu'
import {float} from 'three/tsl'
import {createDiveReef} from '../demo/reef'

test('reef preserves the dive lane and releases the coral, rock and shoal resources',()=>{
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

test('reef detail levels keep the orbit camera clear of overhangs and the swim lane open',()=>{
  let high=0
  for(const detail of [true,false]){
    const scene=new Scene()
    let projected=0
    const reef=createDiveReef(scene,()=>float(1),detail,g=>{
      assert.equal(g.index,null)
      projected+=g.attributes.position.count
    })
    const coral=(scene.getObjectByName('Coral shelves') as Mesh).geometry
    const rock=(scene.getObjectByName('Reef limestone') as Mesh).geometry
    assert.equal(projected,coral.index!.count+rock.index!.count)
    const surge=coral.attributes.surge
    assert.equal(surge.count,coral.attributes.position.count)
    assert.equal(surge.array.some(value=>value>.1),detail)
    assert.ok(surge.array.every(value=>value>=0&&value<1.5))
    assert.equal(coral.attributes.normal.count,coral.attributes.position.count)
    assert.equal(rock.attributes.surface.count,rock.attributes.position.count)
    const vertices=coral.attributes.position.count+rock.attributes.position.count
    if(detail)high=vertices
    else assert.ok(vertices<high*.6)
    for(const shelf of [coral,rock]){
      const p=shelf.attributes.position
      for(let i=0;i<p.count;i+=37){
        const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
        if(Math.abs(x)<20&&Math.abs(z)<20)assert.ok(reef.cameraFloor(x,z)>=y+.3)
      }
    }
    for(let z=-12;z<=12;z+=.1)for(const x of [-2,0,2])assert.ok(reef.cameraFloor(x,z)<-5)
    reef.dispose()
  }
})
