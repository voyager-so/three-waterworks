import { testRenderer as renderer } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene, type InstancedBufferAttribute } from 'three/webgpu'
import { uniform } from 'three/tsl'
import {createOcean} from '../src/index'
import {createSpray} from '../src/spray'

test('spray ring wraps and bounds pending uploads during hidden frames',()=>{
  const clock=uniform(0), spray=createSpray(clock,{style:'storm',capacity:127})
  for(let i=0;i<300;i++){
    clock.value+=1/60
    spray.step(renderer,1/60,{boat:{x:2,z:-2,vx:5,vz:-1}})
  }
  const g=spray.mesh.geometry
  assert.equal(g.instanceCount,127)
  for(const key of ['birth','impulse']){
    const a=g.getAttribute(key) as InstancedBufferAttribute
    assert.ok(a.updateRanges.length<=10)
    assert.ok(a.array.every(Number.isFinite))
    assert.ok(a.updateRanges.every(range=>range.start>=0&&range.start+range.count<=127*4))
  }
  spray.dispose()
})

test('ocean releases its scene objects and rejects updates after disposal',()=>{
  const scene=new Scene()
  const ocean=createOcean(scene)
  assert.equal(scene.children.length,3)
  ocean.splash(40,0)
  assert.equal(ocean.spray.geometry.instanceCount,0)
  ocean.splash(1,1)
  assert.ok(ocean.spray.geometry.instanceCount>0)
  ocean.dispose()
  ocean.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>ocean.splash(0,0),/disposed/)
})

test('shore spray follows exposed rock boundaries even with no boat',()=>{
  const ocean=createOcean(new Scene(),{style:'storm',rocks:[{x:3,z:0,radius:2}]})
  const spray=ocean.spray
  for(let i=0;i<45;i++)ocean.step(renderer,1/60)
  const g=spray.geometry
  assert.ok(g.instanceCount>0)
  const birth=g.getAttribute('birth')
  for(let i=0;i<g.instanceCount;i++){
    const radius=Math.hypot(birth.getX(i)-3,birth.getZ(i))
    assert.ok(radius>2 && radius<2.3)
  }
  ocean.simulation.setRocks([])
  const count=g.instanceCount
  ocean.step(renderer,1/60)
  assert.equal(g.instanceCount,count)
  ocean.dispose()
})
