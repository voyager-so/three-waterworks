import { testRenderer as renderer } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Scene } from 'three/webgpu'
import { createCrowns } from '../src/basin/crowns'

test('tap crown slots stay bounded and scrubbable with no active draw at rest',()=>{
  const scene=new Scene()
  const crowns=createCrowns(scene)
  const mesh=scene.children[0]
  assert.ok(mesh instanceof Mesh)
  assert.equal(mesh.visible,false)
  const g=mesh.geometry
  const impact=g.getAttribute('impact')
  crowns.splash(NaN,0,0)
  crowns.splash(0,0,0,-1)
  crowns.update(renderer,.2)
  assert.equal(g.instanceCount,0)
  for(let j=0;j<20;j++)crowns.splash(j/10,1,2,1.4)
  crowns.update(renderer,2.35)
  assert.equal(g.instanceCount,12)
  assert.ok(Math.abs(impact.getX(0)-.8)<1e-6)
  const snapshot=impact.array.slice()
  crowns.update(renderer,2.4,{enabled:false})
  assert.equal(mesh.visible,false)
  crowns.update(renderer,1)
  assert.equal(g.instanceCount,0)
  crowns.update(renderer,6)
  assert.equal(g.instanceCount,0)
  crowns.update(renderer,2.35)
  assert.equal(mesh.visible,true)
  assert.deepEqual(impact.array,snapshot)
  let disposed=0
  g.addEventListener('dispose',()=>disposed++)
  mesh.material.addEventListener('dispose',()=>disposed++)
  crowns.dispose()
  crowns.dispose()
  assert.equal(disposed,2)
  assert.equal(scene.children.length,0)
  assert.throws(()=>crowns.update(renderer,0),/disposed/)
})
