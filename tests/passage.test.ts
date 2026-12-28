import { testRenderer as renderer } from './frame-fixtures'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createPassageHelm, passageRoute } from '../demo/passage'

test('pilot route intersects all gate centres and is tangent to its velocity',()=>{
  for(let i=0;i<80;i++){
    const t=(50+85*i)/10
    const p=passageRoute(t)
    assert.ok(Math.abs(p.x-12*Math.sin(.8*i))<1e-9)
    assert.ok(Math.abs(p.vx-(passageRoute(t+.001).x-passageRoute(t-.001).x)/.002)<1e-7)
    assert.ok(Math.abs(p.yawRate-(passageRoute(t+.001).heading-passageRoute(t-.001).heading)/.002)<1e-7)
  }
})
test('helm handoff keeps its wake track, turns, stops and restarts far beyond the local patch',()=>{
  const helm=createPassageHelm(()=>{})
  for(let i=0;i<100;i++)helm.pilot.step(renderer,1)
  const p=helm.display()
  assert.ok(p.z>999)
  assert.equal(helm.pilot.pose,undefined)
  helm.pilot.engage(helm.time)
  assert.deepEqual(helm.pilot.pose,p)
  helm.pilot.input.rudder=-1
  helm.pilot.input.throttle=-1
  for(let i=0;i<4;i++)helm.pilot.step(renderer,1)
  assert.equal(helm.display().speed,0)
  assert.ok(helm.display().heading<p.heading-1)
  helm.pilot.input.throttle=1
  helm.pilot.step(renderer,1)
  assert.ok(helm.display().speed>2)
})
test('the same held input at 30 and 120 Hz gives identical 30 Hz buoyancy samples',()=>{
  function run(hz:number){
    const track:number[]=[]
    const helm=createPassageHelm((t,p)=>track.push(t,p.x,p.z,p.heading,p.yawRate))
    helm.pilot.engage(0)
    Object.assign(helm.pilot.input,{rudder:.75,throttle:1})
    for(let i=0;i<12*hz;i++)helm.pilot.step(renderer,1/hz)
    return track
  }
  assert.deepEqual(run(30),run(120))
})
