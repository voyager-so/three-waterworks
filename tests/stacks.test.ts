import test from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Raycaster, Scene, Vector3 } from 'three/webgpu'
import { createStacks } from '../demo/stacks'
import { stacks, tidalBed } from '../demo/tidal-bed'

test('stack bases respect the hydraulic channel and leave an open portal',()=>{
  const scene=new Scene()
  const art=createStacks(scene)
  const rock=scene.getObjectByName('Basalt arch')
  assert.ok(rock instanceof Mesh)
  const p=rock.geometry.getAttribute('position')
  assert.ok(p.count<3*48000)
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    assert.ok(Number.isFinite(x+y+z))
    if(Math.abs(x)<10&&z>=-7&&z<0&&y<.85)assert.ok(tidalBed(x,z)>.09)
  }
  const ray=new Raycaster(new Vector3(),new Vector3(0,1,0),0,12)
  for(const [x,z] of stacks.slice(0,2)){
    assert.ok(art.cameraFloor(x,z)>5)
    ray.ray.origin.set(x,-1,z)
    assert.ok(ray.intersectObject(rock).length)
  }
  for(const x of [-3,-2,-1,0,1,2]){
    ray.ray.origin.set(x,0,-4)
    const hits:{distance:number}[]=ray.intersectObject(rock)
    assert.ok(hits.length>0&&hits[0].distance>3)
  }
  assert.ok(art.cameraFloor(4,9)<1)
  ray.ray.origin.set(4,2.1,9)
  ray.ray.direction.set(-4,-1.1,-14).normalize()
  ray.far=30
  assert.equal(ray.intersectObject(rock).length,0)
  art.dispose()
  assert.equal(scene.children.length,0)
})

test('geometry is repeatable and disposal does not leave objects or repeated releases',()=>{
  const scene=new Scene()
  const a=createStacks(scene),b=createStacks(scene)
  const [x,y]=scene.children as Mesh[]
  assert.deepEqual(x.geometry.attributes.position.array,y.geometry.attributes.position.array)
  assert.ok(!Array.isArray(x.material))
  let freed=0
  x.geometry.addEventListener('dispose',()=>freed++)
  x.material.addEventListener('dispose',()=>freed++)
  a.dispose();a.dispose()
  assert.equal(scene.children.length,1)
  assert.equal(freed,2)
  b.dispose()
})
