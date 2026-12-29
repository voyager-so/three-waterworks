import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Mesh, Scene, Vector3, Vector4 } from 'three/webgpu'
import { createHelicopter } from '../demo/helicopter'
import { silhouette } from '../demo/helicopter-shadow'

const up=new Vector3(0,1,0)
test('low and high sun project both ends of the fuselage onto sea level',()=>{
  const hub=new Vector3(-4,9,22)
  for(const altitude of [.088,.57]){
    const ray=new Vector3(-.52,altitude,-.853).normalize()
    for(const heading of [0,1.42,-2.14]){
      const result=new Vector4()
      silhouette(result,hub,heading,ray,0,-1.92,-2,-2.02,2.46)
      const expected=[new Vector3(0,-1.92,-2),new Vector3(0,-2.02,2.46)].flatMap(p=>{
        p.applyAxisAngle(up,heading).add(hub)
        p.addScaledVector(ray,-p.y/ray.y)
        return [p.x,p.z]
      })
      result.toArray().forEach((n,i)=>assert.ok(Math.abs(n-expected[i])<1e-10))
    }
  }
})

test('rescue rig follows the hub and seeks both rotors and winch without integration',()=>{
  const scene=new Scene(),heli=createHelicopter(scene)
  const hub=new Vector3(4,12,-8),sun=new Vector3(.25,.5,.61)
  const main=scene.getObjectByName('Main rotor')!,tail=scene.getObjectByName('Tail rotor')!
  const line=scene.getObjectByName('Cable')!,hook=scene.getObjectByName('Hook')!
  assert.equal(line.visible,false)
  const seek=()=>{
    heli.update(4.16,hub,Math.PI/2,5,sun)
    scene.updateMatrixWorld()
    return [main,tail,line,hook].map(m=>m.matrixWorld.toArray())
  }
  const start=seek()
  assert.deepEqual(sun.toArray(),[.25,.5,.61])
  assert.ok(main.getWorldPosition(new Vector3()).distanceTo(hub)<1e-9)
  assert.ok(up.clone().transformDirection(tail.matrixWorld).distanceTo(new Vector3(0,0,-1))<1e-9)
  assert.ok(line.visible)
  const end=line.localToWorld(new Vector3(0,-1,0))
  assert.ok(end.distanceTo(new Vector3(4.36,5.92,-10.02))<1e-9)
  assert.ok(end.distanceTo(hook.getWorldPosition(new Vector3()))<1e-9)
  heli.update(5,hub,Math.PI/2,0)
  scene.updateMatrixWorld()
  assert.notDeepEqual(main.matrixWorld.toArray(),start[0])
  assert.notDeepEqual(tail.matrixWorld.toArray(),start[1])
  assert.equal(line.visible,false)
  assert.deepEqual(seek(),start)
  assert.throws(()=>heli.update(1,hub,1,-1),RangeError)
  assert.throws(()=>heli.update(1,hub,1,0,new Vector3()),RangeError)
  heli.dispose()
})

test('aircraft batches opaque details and releases geometry and shared paint',()=>{
  const scene=new Scene(),heli=createHelicopter(scene)
  let disposed=0,paint=0,vertices=0
  const parts:Mesh[]=[]
  scene.traverse(m=>{if(m instanceof Mesh)parts.push(m)})
  assert.equal(parts.length,5)
  const material=parts[0].material
  assert.ok(!Array.isArray(material))
  material.addEventListener('dispose',()=>paint++)
  for(const m of parts){
    assert.equal(m.material,parts[0].material)
    const {position,color,coating}=m.geometry.attributes
    assert.equal(position.count,color.count)
    assert.equal(position.count,coating.count)
    assert.ok(position.array.every(Number.isFinite))
    vertices+=position.count
    m.geometry.addEventListener('dispose',()=>disposed++)
  }
  assert.ok(vertices<30000)
  heli.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(disposed,parts.length)
  assert.equal(paint,1)
})

test('shutter integrates both rotors without adding opaque blades',()=>{
  const scene=new Scene(),heli=createHelicopter(scene,true)
  let released=0
  for(const name of ['Main rotor','Tail rotor']){
    const hub=scene.getObjectByName(name)!
    const disc=hub.children[0]
    assert.ok(disc instanceof Mesh&&!Array.isArray(disc.material))
    assert.equal(disc.material.depthWrite,false)
    assert.equal(disc.material.transparent,true)
    disc.geometry.addEventListener('dispose',()=>released++)
    disc.material.addEventListener('dispose',()=>released++)
  }
  heli.dispose()
  assert.equal(released,4)
  assert.equal(scene.children.length,0)
})

test('high detail separates the cockpit glazing and releases both surfaces',()=>{
  const scene=new Scene(),heli=createHelicopter(scene,true)
  const pane=scene.getObjectByName('Windscreen')
  const frame=scene.getObjectByName('Airframe')
  assert.ok(pane instanceof Mesh&&frame instanceof Mesh)
  assert.notEqual(pane.material,frame.material)
  assert.ok(pane.material.transparent&&!pane.material.depthWrite)
  assert.equal(frame.material.transparent,false)
  let released=0
  for(const mesh of [pane,frame]){
    mesh.material.addEventListener('dispose',()=>released++)
    mesh.geometry.addEventListener('dispose',()=>released++)
  }
  heli.dispose()
  assert.equal(released,4)
})
