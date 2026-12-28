import assert from 'node:assert/strict'
import test from 'node:test'
import {InstancedMesh, Mesh, Scene} from 'three/webgpu'
import {createPortAssets} from '../demo/port-assets.js'
import {bakeWaterline} from '../src/waterline.js'

test('port keeps the sailing lane clear and the colliders outside both render passes',()=>{
  const scene=new Scene(),port=createPortAssets(scene)
  assert.equal(scene.children.length,2)
  assert.equal(port.lights.length,4)
  assert.equal(port.decks.length,port.lights.length)
  for(const [i,[x,z,w,d,y]] of port.decks.entries()){
    const lamp=port.lights[i]
    assert.ok(Math.abs(lamp.x-x)<w&&Math.abs(lamp.z-z)<d)
    assert.ok(lamp.y>y)
  }
  assert.equal(port.beacons.length,2)
  assert.ok(port.cameraFloor(7,11)<3.5)
  assert.ok(port.cameraFloor(-9.41,-1.55)>4)
  let releases=0
  for(const obj of scene.children){
    assert.ok(obj instanceof Mesh)
    assert.ok(obj.geometry.attributes.position.count<240000)
    assert.ok(obj.geometry.attributes.position.array.every(Number.isFinite))
    obj.geometry.addEventListener('dispose',()=>releases++)
  }
  for(const obj of port.colliders){
    assert.ok(obj instanceof InstancedMesh)
    assert.equal(obj.parent,null)
    obj.addEventListener('dispose',()=>releases++)
  }
  for(const n of [256,257]){
    const dx=64/(n-1)
    const map=bakeWaterline(port.colliders,n)
    const d=(x:number,z:number)=>map[Math.round((x+32)/dx)+n*Math.round((z+32)/dx)]
    for(let z=-22;z<=22;z+=dx)for(let x=-2;x<=2;x+=dx)assert.ok(d(x,z)>0)
    for(const x of [-12.31,5.96])assert.ok(d(x,-19.83)<0)
    // Open water between the two front piles beneath the planked span.
    assert.ok(d(5.77,3.6)>0)
    assert.ok(d(5.77,4.73)<0)
  }
  port.dispose()
  port.dispose()
  assert.equal(releases,4)
  assert.equal(scene.children.length,0)
})
