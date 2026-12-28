import test from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Mesh, Raycaster, Scene, Triangle, Vector3 } from 'three/webgpu'
import { float } from 'three/tsl'
import { createBallastDeck } from '../demo/ballast-deck'

test('the tank is clear through both long faces, including the starting view',()=>{
  const scene=new Scene()
  const deck=createBallastDeck(scene)
  const water=new Box3(new Vector3(-4,.5,-1.1),new Vector3(4,3.5,1.1))
  const tri=new Triangle()
  let count=0
  for(const mesh of scene.children){
    assert.ok(mesh instanceof Mesh)
    const p=mesh.geometry.attributes.position
    assert.ok(p.array.every(Number.isFinite))
    assert.ok(!mesh.material.transparent)
    for(let i=0;i<p.count;i+=3){
      tri.a.fromBufferAttribute(p,i)
      tri.b.fromBufferAttribute(p,i+1)
      tri.c.fromBufferAttribute(p,i+2)
      assert.ok(!water.intersectsTriangle(tri),'metal inside particle volume at vertex '+i)
      count++
    }
  }
  assert.ok(count<=24000)
  const ray=new Raycaster()
  for(const z of [-6,6,8.2,12]){
    ray.ray.origin.set(z===8.2?5:0,3.6,z)
    for(const x of [-2,0,2]){
      const direction=new Vector3(x,1.36,0).sub(ray.ray.origin)
      ray.far=direction.length()
      ray.ray.direction.copy(direction.normalize())
      assert.equal(ray.intersectObjects(scene.children).length,0)
    }
  }
  deck.dispose()
})

test('only the measuring bed samples caustics and ship motion leaves mesh transforms fixed',()=>{
  const scene=new Scene()
  let samples=0
  const deck=createBallastDeck(scene,()=>{samples++;return float(1)})
  assert.equal(samples,1)
  assert.equal(scene.children.length,2)
  const bed=scene.getObjectByName('Ballast measuring bed')
  assert.ok(bed instanceof Mesh)
  bed.geometry.computeBoundingBox()
  const box=bed.geometry.boundingBox!
  assert.equal(box.min.x,-4)
  assert.equal(box.max.x,4)
  assert.ok(Math.abs(box.max.z-1.1)<1e-6&&Math.abs(box.min.z+1.1)<1e-6)
  assert.ok(box.min.y>.48&&box.max.y<.5)
  let released=0
  for(const child of scene.children){
    assert.ok(child instanceof Mesh)
    child.geometry.addEventListener('dispose',()=>released++)
    child.material.addEventListener('dispose',()=>released++)
  }
  for(const t of [0,1,4.2,.5]){
    deck.update(t,.24*Math.cos(t),.15*Math.sin(t))
    scene.updateMatrixWorld()
    for(const item of scene.children)assert.ok(item.matrixWorld.equals(scene.matrixWorld))
  }
  deck.dispose()
  deck.dispose()
  assert.equal(samples,1)
  assert.equal(released,4)
  assert.equal(scene.children.length,0)
  assert.throws(()=>deck.update(0,0,0),/disposed/)
})
