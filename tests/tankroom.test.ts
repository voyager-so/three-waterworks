import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Raycaster, Scene, Vector3 } from 'three/webgpu'
import { createTankroom } from '../demo/tankroom'

test('tank bed, fixed hardware and orbit leave the solver and camera volumes clear',()=>{
  const scene=new Scene(),room=createTankroom(scene)
  const shell=scene.getObjectByName('Tidal laboratory')
  assert.ok(shell instanceof Mesh)
  const p=shell.geometry.getAttribute('position')
  const kind=shell.geometry.getAttribute('finish')
  assert.ok(p.count/3<22000)
  assert.equal(kind.count,p.count)
  let markings=0
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    assert.ok(Number.isFinite(x+y+z))
    if(Math.abs(x)<3&&Math.abs(z)<2){
      assert.ok(y<0||y>4)
      if(y>-.02&&y<0&&kind.getX(i)===2)markings++
    }
  }
  assert.ok(markings>2000)
  const ray=new Raycaster()
  for(let k=0;k<32;k++){
    const a=k*Math.PI/16
    for(const radius of [5.5,10]){
      ray.ray.origin.set(radius*Math.cos(a),1.3,radius*Math.sin(a))
      ray.ray.direction.set(-Math.cos(a),0,-Math.sin(a))
      ray.far=radius-4
      assert.equal(ray.intersectObject(shell).length,0)
    }
  }
  // Check the open projected slots against the actual rays at the floor.
  const sun=new Vector3(-.7,.57,-.43).normalize()
  ray.far=19
  ray.ray.direction.copy(sun)
  for(const z of [-1.8,-1.2,0,1.2,1.8]){
    ray.ray.origin.set(0,.05,z)
    const q=z-11.69*.43/.7
    const slot=q-4.008*Math.floor(q/4.008)
    const open=slot>.7181+.8684*.43/.7 && slot<4.008-.7181
    assert.equal(ray.intersectObject(shell).length===0,open)
  }
  room.dispose()
})

test('impactor transforms are pickable immediately and dispose is idempotent',()=>{
  const scene=new Scene()
  const room=createTankroom(scene)
  assert.equal(scene.children.length,2)
  const ray=new Raycaster(new Vector3(.5,1,5),new Vector3(0,0,-1))
  room.update(3,{x:.5,y:1,z:.25,radius:.52})
  const hit=ray.intersectObject(room.striker)[0]
  assert.ok(Math.abs(hit.distance-4.23)<1e-5)
  room.update(1,{x:0,y:0,z:0,radius:0})
  assert.equal(room.striker.visible,false)
  let released=0
  for(const mesh of scene.children){
    assert.ok(mesh instanceof Mesh)
    assert.equal(mesh.material.transparent,false)
    mesh.geometry.addEventListener('dispose',()=>released++)
    mesh.material.addEventListener('dispose',()=>released++)
  }
  room.dispose()
  room.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(released,4)
  assert.throws(()=>room.update(0,{x:0,y:0,z:0,radius:1}),/disposed/)
})
