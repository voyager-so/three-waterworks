import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Mesh, Scene, Vector3 } from 'three/webgpu'
import { createTrawler } from '../demo/trawler'

test('fishing trawler has a six metre footprint and a loaded waterline',()=>{
  const scene=new Scene()
  const vessel=createTrawler(scene)
  const hull=vessel.root.getObjectByName('Trawler hull and gear') as Mesh
  const box=new Box3().setFromObject(hull)
  assert.ok(Math.abs(box.min.z+3)<.01 && Math.abs(box.max.z-3)<.01)
  assert.ok(Math.abs(box.min.x+1.025)<.01 && Math.abs(box.max.x-1.025)<.01)
  assert.ok(Math.abs(box.min.y+.55)<.01 && Math.abs(box.max.y-3.68)<.01)
  const color=hull.geometry.attributes.color
  assert.ok(color.array.some(v=>v>=8))
  for(const child of vessel.root.children){
    assert.ok(child instanceof Mesh)
    assert.ok(child.geometry.attributes.position.array.every(Number.isFinite))
  }
  vessel.dispose()
  assert.equal(scene.children.length,0)
})

test('trawler pose belongs to the host and shared resources release exactly once',()=>{
  const scene=new Scene()
  const boat=createTrawler(scene)
  const {root}=boat
  const radar=root.getObjectByName('Trawler radar')!
  root.position.set(-3,.12,1)
  root.rotation.set(.12,-.7,-.18,'YXZ')
  const q=root.quaternion.clone()
  boat.update(5)
  const angle=radar.rotation.y
  boat.update(6)
  assert.notEqual(radar.rotation.y,angle)
  boat.update(5)
  assert.equal(radar.rotation.y,angle)
  assert.ok(root.position.equals(new Vector3(-3,.12,1)) && root.quaternion.equals(q))
  assert.throws(()=>boat.update(NaN),RangeError)
  const assets=new Set()
  let releases=0
  for(const o of root.children){
    if(!(o instanceof Mesh))continue
    for(const asset of [o.geometry,o.material]){
      if(assets.has(asset))continue
      assets.add(asset)
      asset.addEventListener('dispose',()=>releases++)
    }
  }
  boat.dispose()
  boat.dispose()
  assert.equal(releases,assets.size)
  assert.equal(scene.children.length,0)
  assert.throws(()=>boat.update(1),/disposed/)
})
