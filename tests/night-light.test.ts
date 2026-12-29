import assert from 'node:assert/strict'
import test from 'node:test'
import {Color,Group,Mesh,Scene,Vector3} from 'three/webgpu'
import {makeTestRenderer} from './frame-fixtures'
import {bladeSparks} from '../demo/night-sparks'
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

test('blade flashes remain in the water after the paddle leaves and then die away',()=>{
  const scene=new Scene(),sparks=bladeSparks(scene)
  const layer=scene.getObjectByName('Blade eddies')
  assert.ok(layer instanceof Mesh)
  const attr=layer.geometry.getAttribute('spark')
  sparks.shed(new Vector3(3,0,-2),1,0,1)
  sparks.step(0)
  const start=attr.getX(0)
  assert.ok(Math.abs(start-3)<.24&&attr.getW(0)>0)
  for(let i=1;i<=20;i++)sparks.step(i/60)
  assert.ok(Math.abs(attr.getX(0)-start)>.001)
  sparks.update(0)
  assert.equal(layer.visible,false)
  sparks.update(1)
  assert.equal(layer.visible,true)
  for(let i=21;i<=130;i++)sparks.step(i/60)
  for(let i=0;i<attr.count;i++)assert.equal(attr.getW(i),0)
  sparks.dispose()
  assert.equal(scene.children.length,0)
})
