import assert from 'node:assert/strict'
import test from 'node:test'
import { Mesh, Scene } from 'three/webgpu'
import { createFountain } from '../demo/fountain'

test('twin nozzle footprints agree with the gravity arc',()=>{
  const scene=new Scene()
  const fountain=createFountain(scene)
  assert.equal(fountain.impacts.length,2)
  assert.deepEqual(fountain.impacts.map(({z})=>z),[-3.3,3.3])
  const heads=scene.getObjectByName('Bronze lions')
  assert.ok(heads instanceof Mesh)
  const points=heads.geometry.getAttribute('position')
  const normals=heads.geometry.getAttribute('normal')
  for(const {x,z,vx,vy,radius} of fountain.impacts){
    const flight=(x+5.53)/vx
    assert.ok(Math.abs(1.39+.48*flight-.5*9.81*flight*flight)<1e-6)
    assert.ok(Math.abs(.48-9.81*flight-vy)<1e-6)
    assert.ok(x+radius< -3)
    for(let i=0;i<=100;i++){
      const t=i*flight/100
      const y=1.39+.48*t-4.905*t*t
      assert.ok(fountain.cameraFloor(-5.53+t*vx,z)>y+.42)
    }
    let nozzle=false
    for(let i=0;i<points.count;i++){
      assert.ok(Math.abs(1-Math.hypot(normals.getX(i),normals.getY(i),normals.getZ(i)))<1e-5)
      const r=Math.hypot(points.getY(i)-1.39,points.getZ(i)-z)
      if(Math.abs(points.getX(i)+5.53)<.005&&Math.abs(r-radius)<.01)nozzle=true
    }
    assert.ok(nozzle)
  }
  fountain.dispose()
})

test('fountain controls remain independent without rebuilding meshes',()=>{
  const scene=new Scene()
  const fountain=createFountain(scene)
  const visible=()=>scene.children.filter(obj=>obj.visible).map(obj=>obj.name)
  assert.equal(scene.children.length,4)
  fountain.update(5,true,1,0)
  assert.deepEqual(visible(),['Bronze lions'])
  fountain.update(5,false,1,1)
  assert.deepEqual(visible(),['Bronze lions','Fountain jets','Fountain foam'])
  fountain.update(0,true,0,.48)
  assert.deepEqual(visible(),['Bronze lions','Fountain jets','Fountain spray'])
  fountain.update(-1,true,1,1.5)
  assert.equal(visible().length,4)
  assert.throws(()=>fountain.update(NaN,true,1,1),RangeError)
  let released=0
  for(const obj of scene.children){
    assert.ok(obj instanceof Mesh)
    obj.geometry.addEventListener('dispose',()=>released++)
    obj.material.addEventListener('dispose',()=>released++)
  }
  fountain.dispose()
  fountain.dispose()
  assert.equal(released,8)
  assert.equal(scene.children.length,0)
  assert.throws(()=>fountain.update(0,true,1,1))
})
