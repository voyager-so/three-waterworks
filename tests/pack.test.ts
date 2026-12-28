import { makeTestRenderer } from './frame-fixtures'
import { testCamera as camera } from './frame-fixtures'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Raycaster, Scene, Vector3 } from 'three/webgpu'
import { createPack } from '../demo/pack'

test('a glancing tap on snow splits the visible plate and frees the previous mesh',()=>{
  const scene=new Scene()
  const ice=createPack(scene,false)
  const renderer=makeTestRenderer()
  try {
    ice.update(renderer,0,true,1,0)
    const plates=()=>scene.children.filter(o=>o.name==='Drifting ice')
    const count=plates().length
    const origin=new Vector3(2.4,1.5,7.8)
    const hit=new Vector3()
    const ray=new Raycaster(origin,new Vector3(-1,.25,.7).sub(origin).normalize())
    assert.ok(ice.pickSolid?.(ray,hit))
    assert.ok(hit.y>0)
    ice.splash(hit.x,hit.z,1.4)
    assert.ok(scene.getObjectByName('Propagating fracture'))
    for(let i=0;i<45;i++)ice.step(renderer,1/60,false,0,camera)
    ice.update(renderer,0,true,1,0)
    assert.equal(plates().length,count+1)
    assert.equal(scene.getObjectByName('Propagating fracture'),undefined)
  } finally {ice.dispose()}
  assert.equal(scene.children.length,0)
})
