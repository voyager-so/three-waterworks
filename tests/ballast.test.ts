import assert from 'node:assert/strict'
import test from 'node:test'
import { Euler, Vector3 } from 'three/webgpu'
import { createShipFrame, lowestMode } from '../demo/ballast-motion'

test('ship gravity and light map back to fixed world directions through changing heel and trim',()=>{
  const ship=createShipFrame()
  const up=new Vector3(0,1,0),light=new Vector3(.24,.90,-.3).normalize()
  let peak=0
  for(let i=0;i<2400;i++){
    const {gravity,sun,roll,pitch}=ship.tick(i/60,1/60,1.5)
    const forward=new Euler(pitch,0,roll,'XYZ')
    assert.ok(gravity.clone().applyEuler(forward).addScaledVector(up,9.81).length()<1e-12)
    assert.ok(sun.clone().applyEuler(forward).distanceTo(light)<1e-12)
    peak=Math.max(peak,Math.abs(roll))
    assert.ok(Math.abs(pitch)<.12)
  }
  assert.ok(peak>.26&&peak<.31)
  assert.ok(2*Math.PI/lowestMode>4&&2*Math.PI/lowestMode<5)
})
