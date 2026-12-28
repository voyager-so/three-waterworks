import assert from 'node:assert/strict'
import test from 'node:test'
import {Color,Group,Vector3} from 'three/webgpu'
import {makeTestRenderer} from './frame-fixtures'
import {nightLights} from '../demo/night-light'

test('lamp paths borrow moving fixtures and share one slope update per time and device',()=>{
  const lamps=Array.from({length:8},()=>({position:new Vector3(),intensity:new Color()}))
  const rig=nightLights(lamps,new Group(),new Vector3(1,.8,3))
  for(const [i,lamp] of rig.lamps.entries()){
    assert.equal(lamp.position,lamps[i].position)
    assert.equal(lamp.intensity,lamps[i].intensity)
    assert.equal(lamp.slopes,rig.lamps[0].slopes)
  }
  let calls=0
  const renderer=makeTestRenderer(()=>{calls++})
  rig.update(renderer,0)
  rig.update(renderer,0)
  assert.equal(calls,1)
  rig.update(renderer,1)
  assert.equal(calls,2)
  rig.dispose()
  rig.dispose()
  assert.throws(()=>rig.update(renderer,1),/disposed/)
})
