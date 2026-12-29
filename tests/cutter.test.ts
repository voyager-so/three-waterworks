import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Color, Mesh, Scene, Vector3 } from 'three/webgpu'
import { createCutter } from '../demo/cutter'

test('rescue cutter has a stable local waterline and leaves buoyancy transforms to the caller',()=>{
  const scene=new Scene()
  const vessel=createCutter(scene)
  const {root}=vessel
  const hull=root.getObjectByName('Cutter hull and fittings') as Mesh
  const bounds=new Box3().setFromObject(hull)
  assert.ok(bounds.min.y<-.9 && bounds.min.y>-1.01)
  assert.ok(bounds.max.y>7 && bounds.max.y<7.5)
  assert.ok(bounds.min.z< -7 && bounds.max.z>7)
  assert.ok(bounds.max.x>2 && bounds.max.x<2.25)
  assert.ok(hull.geometry.getAttribute('position').array.every(Number.isFinite))
  const radar=root.getObjectByName('Rotating radar')!
  const dir=new Vector3(1,2,-1)
  const key=new Color()
  root.position.set(3,-.68,7)
  root.rotation.set(.18,1.38,-.29,'YXZ')
  const q=root.quaternion.clone()
  vessel.update(1,dir,key)
  const a=radar.rotation.y
  vessel.update(1.3,dir,key)
  assert.notEqual(radar.rotation.y,a)
  vessel.update(1,dir,key)
  assert.equal(a,radar.rotation.y)
  assert.ok(root.quaternion.equals(q))
  assert.ok(root.position.equals(new Vector3(3,-.68,7)))
  assert.throws(()=>vessel.update(NaN,dir,key),RangeError)
  const resources=new Set()
  let released=0
  for(const obj of root.children){
    if(!(obj instanceof Mesh))continue
    for(const asset of [obj.geometry,obj.material]){
      if(resources.has(asset))continue
      resources.add(asset)
      asset.addEventListener('dispose',()=>released++)
    }
  }
  vessel.dispose()
  vessel.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(released,resources.size)
  assert.throws(()=>vessel.update(3,dir,key),/disposed/)
})

test('storm wipers sweep three panes in the hull batch and seek back to rest',()=>{
  const vessel=createCutter(new Scene(),true)
  const hull=vessel.root.getObjectByName('Cutter hull and fittings') as Mesh
  const positions=hull.geometry.getAttribute('position')
  const at=(t:number)=>{
    vessel.update(t,new Vector3(0,1,0),new Color())
    return positions.array.slice()
  }
  try{
    const initial=at(0)
    assert.notDeepEqual(at(.31),initial)
    assert.deepEqual(at(0),initial)
    assert.ok('updateRanges' in positions&&positions.updateRanges.length===3)
  }finally{vessel.dispose()}
})
