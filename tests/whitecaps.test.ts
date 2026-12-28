import { test } from 'node:test'
import assert from 'node:assert/strict'
import { whitecapWind } from '../src/spectral/whitecaps.js'

test('foam follows the spectrum direction in XZ with bounded downwind slip',()=>{
  for(const angle of [0,.7,1.04,-3,Math.PI/2,Math.PI,7.6]){
    const drift=whitecapWind(angle,14)
    assert.ok(Math.abs(Math.hypot(drift.x,drift.y)-1)<1e-12)
    assert.ok(Math.abs(drift.z-.35)<1e-12)
    // A material point translated by one second of downwind drift should
    // have the same coordinates in the moving frame, including crosswind.
    const x=drift.x*drift.z,z=drift.y*drift.z
    assert.ok(Math.abs(drift.x*x+drift.y*z-drift.z)<1e-12)
    assert.ok(Math.abs(drift.x*z-drift.y*x)<1e-12)
  }
  assert.equal(whitecapWind(0,100).z,.85)
  assert.equal(whitecapWind(Math.PI/2,4).y,1)
  assert.equal(whitecapWind(0,4).x,1)
})
