import { testCamera as camera, makeTestRenderer } from './frame-fixtures'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Scene } from 'three/webgpu'
import { createRuntime } from '../demo/runtime'
import { route } from '../demo/scenery'

test('helm preserves route pose, holds heading at rest and feeds the same launch and wake',()=>{
  const renderer=makeTestRenderer()
  const scene=new Scene()
  const runtime=createRuntime(scene,'reef',true,true)
  const pilot=runtime.pilot!
  const launch=scene.getObjectByName('Coastal launch')!
  const step=(wake=true)=>{
    runtime.step(renderer,1/30,wake,1,camera)
    runtime.update(renderer,0,true,1,1)
  }
  for(let i=0;i<29;i++)step()
  assert.deepEqual(runtime.boat(),route(runtime.time))
  const before=launch.position.clone()
  pilot.engage(runtime.time)
  runtime.update(renderer,0,true,1,1)
  assert.ok(before.distanceTo(launch.position)<1e-8)
  pilot.input.throttle=-1
  for(let i=0;i<50;i++)step()
  assert.equal(pilot.pose!.speed,0)
  const heading=pilot.pose!.heading
  pilot.input.rudder=-1
  for(let i=0;i<30;i++)step(false)
  assert.ok(pilot.pose!.heading<heading)
  assert.equal(launch.rotation.y,pilot.pose!.heading)
  assert.ok([...launch.quaternion].every(Number.isFinite))
  assert.equal(runtime.ocean!.hulls[0].value.x,launch.position.x)
  pilot.input.throttle=1
  step()
  assert.ok(pilot.pose!.speed>0)
  assert.deepEqual(runtime.boat(),pilot.pose)
  runtime.dispose()
  assert.equal(scene.children.length,0)
})
