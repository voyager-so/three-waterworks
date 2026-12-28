import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Mesh, Scene, Vector3 } from 'three/webgpu'
import { createHeadlands } from '../demo/headlands'

test('the storm capes frame an open strait and stay outside the orbit and water grid',()=>{
  const scene=new Scene(),coast=createHeadlands(scene)
  const rock=scene.getObjectByName('Storm capes')
  assert.ok(rock instanceof Mesh)
  const p=rock.geometry.attributes.position
  assert.ok(p.count<45000)
  const sectors=new Set<number>()
  let left=0,right=0
  const eye=new Vector3(21.6,5.65,-15.7)
  const forward=new Vector3(-1.25,5.65,0).sub(eye).normalize()
  const side=forward.clone().cross(new Vector3(0,1,0))
  const point=new Vector3()
  for(let i=0;i<p.count;i++){
    point.fromBufferAttribute(p,i)
    const {x,z}=point
    assert.ok(Math.hypot(x,z)>58)
    assert.ok(Math.max(Math.abs(x),Math.abs(z))<260)
    if(point.y<=0)continue
    sectors.add(Math.floor(Math.atan2(z,x)*180/Math.PI))
    point.sub(eye)
    const slope=point.dot(side)/point.dot(forward)
    assert.ok(Math.abs(slope)>.19)
    if(slope<0)left++
    else right++
  }
  assert.ok(left>right&&right>0&&sectors.size<108)
  coast.dispose()
})

test('the flock keeps its geometry, replays identical poses and releases shared material',()=>{
  const scene=new Scene(),coast=createHeadlands(scene)
  const birds=scene.getObjectByName('Gale riders')
  assert.ok(birds instanceof Mesh&&!Array.isArray(birds.material))
  const p=birds.geometry.attributes.position
  const initial=p.array.slice()
  for(let t=0;t<=41;t+=.5){
    coast.update(t)
    for(let i=0;i<p.count;i++){
      assert.ok(p.getY(i)>9&&p.getY(i)<18)
      assert.ok(Math.hypot(p.getX(i),p.getZ(i))>50)
    }
  }
  assert.notDeepEqual(p.array,initial)
  coast.update(0)
  assert.deepEqual(p.array,initial)
  assert.throws(()=>coast.update(NaN),RangeError)
  let releases=0
  birds.material.addEventListener('dispose',()=>releases++)
  for(const m of scene.children){
    assert.ok(m instanceof Mesh)
    m.geometry.addEventListener('dispose',()=>releases++)
  }
  coast.dispose()
  coast.dispose()
  assert.equal(releases,3)
  assert.equal(scene.children.length,0)
  assert.throws(()=>coast.update(1),/disposed/)
})
