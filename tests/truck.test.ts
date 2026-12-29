import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Box3, Mesh, Raycaster, Scene, Vector3 } from 'three/webgpu'
import { createTruck } from '../demo/truck'

function near(actual:number,target:number){
  assert.ok(Math.abs(actual-target)<.002,actual+' vs '+target)
}

test('truck fits the ford footprint and each tyre touches the road at zero pose',()=>{
  const scene=new Scene(),truck=createTruck(scene)
  const bounds=new Box3().setFromObject(truck.root,true)
  near(bounds.max.x,.97)
  near(bounds.min.x,-.97)
  near(bounds.max.z,2.175)
  near(bounds.min.z,-2.175)
  near(bounds.min.y,0)
  const wheels=truck.root.children.filter(m=>m.name==='Wheel')
  assert.equal(wheels.length,4)
  for(const m of wheels){
    near(Math.abs(m.position.x),.8)
    near(Math.abs(m.position.z),1.3)
    const b=new Box3().setFromObject(m,true)
    near(b.min.y,0)
    near(b.max.y,.84)
    near(b.max.x-b.min.x,.3)
  }
  truck.dispose()
})

test('rolling distance works in reverse, preserves vehicle pose and releases shared geometry once',()=>{
  const scene=new Scene(),truck=createTruck(scene)
  const {root}=truck
  root.position.set(4,1,7)
  root.rotation.y=.37
  const assets=new Set<{dispose():void}>()
  let disposed=0
  for(const m of root.children){
    assert.ok(m instanceof Mesh)
    for(const item of [m.geometry,m.material]){
      if(!assets.has(item))item.addEventListener('dispose',()=>disposed++)
      assets.add(item)
    }
  }
  assert.equal(assets.size,3)
  for(const d of [7,-2,0,7]){
    truck.update(d,5)
    for(const m of root.children)near(m.rotation.x,m.name==='Wheel'?d/.42:0)
    assert.ok(root.position.equals(new Vector3(4,1,7)))
    near(root.rotation.y,.37)
  }
  truck.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(disposed,3)
})

test('front detail preserves clear sightlines to both projector lenses and the windshield',()=>{
  const scene=new Scene(),truck=createTruck(scene)
  const body=truck.root.getObjectByName('Coachwork')
  assert.ok(body instanceof Mesh)
  const {position,finish}=body.geometry.attributes
  assert.equal(finish.count,position.count)
  assert.ok(position.count<24000)
  const sightline=(x:number,y:number)=>{
    const ray=new Raycaster(new Vector3(x,y,4),new Vector3(0,0,-1))
    const hit=ray.intersectObject(body)[0]
    assert.ok(hit?.face)
    return finish.getX(hit.face.a)
  }
  for(const side of [-1,1]){
    assert.equal(sightline(.624*side,1.006),4)
    assert.equal(sightline(.358*side,1.595),1)
  }
  assert.equal(sightline(.071,1.066),2)
  truck.dispose()
})

test('the sprung body lags a rise and settles without moving the contact plane',()=>{
  const truck=createTruck(new Scene())
  const {root}=truck,body=root.children[0]
  root.position.set(19,.88,0)
  truck.update(0,0,true)
  root.position.y=.95
  truck.update(0,1/60,true)
  const rise=body.position.y
  assert.ok(rise<0&&rise>=-.091)
  truck.update(0,1/60,true)
  assert.equal(body.position.y,rise)
  for(let tick=2;tick<=120;tick++)truck.update(0,tick/60,true)
  near(body.position.y,0)
  assert.equal(root.position.y,.95)
  truck.dispose()
})
