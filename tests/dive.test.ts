import { testRenderer as renderer } from './frame-fixtures'

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DoubleSide, Scene } from 'three/webgpu'
import { createDive } from '../demo/dive'

test('a dive can pass beneath the surface without penetrating the central channel',()=>{
  const scene=new Scene()
  const dive=createDive(scene,true)
  assert.equal(dive.ocean!.mesh.material.side,DoubleSide)
  for(let i=0;i<=120;i++){
    const t=i*Math.PI/30
    const x=1.54*Math.sin(t),y=-1.3+3.65*Math.cos(t),z=10*Math.cos(.5*t)
    assert.ok(dive.cameraFloor(x,z)<y)
  }
  dive.update(renderer,0,false,1,1)
  dive.dispose()
  assert.equal(scene.children.length,0)
})
