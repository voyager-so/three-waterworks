import assert from 'node:assert/strict'
import {test} from 'node:test'
import {harbourRun,skerries} from '../demo/storm-run'

test('harbour autopilot clears the helm chart with room for the hull',()=>{
  for(let i=0;i<=7400;i++){
    const t=i/100,{x,z,vx,vz}=harbourRun(t)
    for(const reef of skerries)
      assert.ok(Math.hypot(x-reef.x,z-reef.z)>1.8*reef.radius+2.3)
    const next=harbourRun(t+.001)
    assert.ok(Math.hypot((next.x-x)*1000-vx,(next.z-z)*1000-vz)<.001)
  }
})
