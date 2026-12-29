import { makeTestRenderer } from './frame-fixtures'
import { testCamera as camera } from './frame-fixtures'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Raycaster, Scene, Vector3 } from 'three/webgpu'
import { impactTime,surgeHeight } from '../demo/calving'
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
    for(const floe of plates()){
      assert.ok(floe instanceof Mesh)
      const g=floe.geometry
      assert.equal(g.attributes.normal.count,g.attributes.position.count)
      assert.ok(g.attributes.normal.array.every(Number.isFinite))
      assert.equal(g.userData.pigment.length,3*g.userData.solidVertices)
      assert.ok(g.userData.outlets.every((p:Vector3)=>Number.isFinite(p.length())))
    }
    assert.equal(scene.getObjectByName('Propagating fracture'),undefined)
  } finally {ice.dispose()}
  assert.equal(scene.children.length,0)
})

test('the calving crest travels into the pack and passes each floe once',()=>{
  for(const age of [.5,1.5,4,7]){
    const front=-35.3+5.12*age
    const h=surgeHeight(3.3,front,age)
    assert.ok(h>0&&h<1)
    assert.ok(surgeHeight(3.3,front-2.75,age)<0)
    assert.ok(Math.abs(surgeHeight(3.3+5.12*age,-35.3,age)-h)<1e-6)
  }
  assert.equal(surgeHeight(3.3,-35.3,-impactTime),0)
  assert.equal(surgeHeight(3.3,20,13),0)
})

test('the moving serac and submerged shelf are optional and owned by the high study',()=>{
  for(const high of [true,false]){
    const scene=new Scene()
    const ice=createPack(scene,false,high)
    assert.equal(ice.transmission,high)
    assert.equal(!!scene.getObjectByName('Breaking serac'),high)
    assert.equal(!!scene.getObjectByName('Calving spray'),high)
    ice.dispose()
    assert.equal(scene.children.length,0)
  }
})
