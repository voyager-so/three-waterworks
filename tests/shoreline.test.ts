import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Scene} from 'three/webgpu'
import {shorelineScale} from '../src/shoreline'
import {createOcean,sampleWaves} from '../src/index'

test('shore envelope follows the same smooth ramp for probes and picking',()=>{
  const shoreline={start:-3,end:5.5}
  const ocean=createOcean(new Scene(),{shoreline})
  assert.equal(shorelineScale(-4,shoreline),1)
  assert.equal(shorelineScale(1.25,shoreline),.5)
  assert.equal(shorelineScale(6,shoreline),0)
  shoreline.end=40
  assert.equal(ocean.elevation(2,1.25),sampleWaves(2,1.25,0,'reef')*.5)
  ocean.splash(0,7)
  assert.equal(ocean.spray.geometry.instanceCount,0)
  ocean.splash(2,4)
  const births=ocean.spray.geometry.getAttribute('birth')
  assert.ok(Math.abs(births.getY(0)-ocean.elevation(2,4))<1e-6)
  ocean.dispose()
  assert.throws(()=>createOcean(new Scene(),{shoreline:{start:3,end:3}}),/Shoreline/)
})
