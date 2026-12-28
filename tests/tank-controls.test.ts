import assert from 'node:assert/strict'
import test from 'node:test'
import { Ray, Vector3 } from 'three/webgpu'
import { pickSphere } from '../demo/tank-controls'

test('grabbing off centre preserves depth and does not snap to the cursor',()=>{
  const position=new Vector3(1,2,-1)
  const body={sphere:()=>({...position,radius:.6}),move:(x:number,y:number,z:number)=>{position.set(x,y,z)},release(){}}
  const ray=(x:number,y:number)=>new Ray(new Vector3(0,0,4),new Vector3(x,y,-5).normalize())
  const view=new Vector3(0,0,-1)
  assert.equal(pickSphere(ray(5,2),view,body),undefined)
  const start=ray(1.3,2.1)
  const drag=pickSphere(start,view,body)
  assert.ok(drag)
  drag(start)
  assert.ok(position.distanceTo(new Vector3(1,2,-1))<1e-8)
  drag(ray(.3,1.1))
  drag(new Ray(new Vector3(),new Vector3(1,0,0)))
  assert.ok(position.distanceTo(new Vector3(0,1,-1))<1e-8)
})
