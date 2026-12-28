import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Mesh, Raycaster, Scene, Vector3 } from 'three/webgpu'
import { createLighthouse, lighthouseHeading, lighthouseLamp } from '../demo/lighthouse'

test('two beacon draws share a coating and fit the 2.55 m circular foundation',()=>{
  const scene=new Scene(),tower=createLighthouse(scene)
  assert.equal(scene.children.length,2)
  let low=Infinity,high=-Infinity,radius=0,triangles=0,released=0
  scene.updateMatrixWorld()
  for(const m of scene.children){
    assert.ok(m instanceof Mesh)
    const {position,color,coating}=m.geometry.attributes
    assert.ok(position.array.every(Number.isFinite))
    assert.equal(position.count,color.count)
    assert.equal(position.count,coating.count)
    const p=new Vector3()
    for(let i=0;i<position.count;i++){
      p.fromBufferAttribute(position,i).applyMatrix4(m.matrixWorld)
      radius=Math.max(radius,Math.hypot(p.x+2,p.z))
      low=Math.min(low,p.y)
      high=Math.max(high,p.y)
    }
    triangles+=position.count/3
    m.geometry.addEventListener('dispose',()=>released++)
  }
  assert.ok(Math.abs(low-1.7)<1e-6&&Math.abs(high-17.6)<1e-6)
  assert.ok(Math.abs(radius-2.55)<1e-6)
  assert.ok(triangles<24000)
  const [shell,optic]=scene.children
  assert.ok(shell instanceof Mesh&&optic instanceof Mesh&&!Array.isArray(shell.material))
  assert.equal(shell.material,optic.material)
  shell.material.addEventListener('dispose',()=>released++)
  tower.dispose()
  tower.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(released,3)
  assert.throws(()=>tower.update(0),/disposed/)
})

test('lens optical axis follows absolute heading and passes through the lantern cage',()=>{
  const scene=new Scene(),tower=createLighthouse(scene)
  const lens=scene.getObjectByName('Fresnel lantern')!
  assert.deepEqual(lighthouseLamp.toArray(),[-2,15.32,0])
  for(const t of [0,.375,4.875,2.625,-1.875,9.375]){
    tower.update(t)
    scene.updateMatrixWorld()
    const origin=lens.getWorldPosition(new Vector3())
    assert.ok(origin.distanceTo(lighthouseLamp)<1e-8)
    const d=lens.getWorldDirection(new Vector3()),a=lighthouseHeading(t)
    assert.ok(d.distanceTo(new Vector3(Math.sin(a),0,Math.cos(a)))<1e-8)
    const eye=origin.clone().addScaledVector(d,12)
    const hits=new Raycaster(eye,d.negate()).intersectObjects(scene.children)
    assert.equal(hits[0].object,lens)
  }
  assert.equal(lighthouseHeading(0),0)
  assert.ok(Math.abs(lighthouseHeading(9)-2*Math.PI)<1e-8)
  assert.throws(()=>tower.update(NaN),RangeError)
  tower.dispose()
})
