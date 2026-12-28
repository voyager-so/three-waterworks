import test from 'node:test'
import assert from 'node:assert/strict'
import { Scene,Mesh } from 'three/webgpu'
import { createBeach } from '../demo/beach'
import { swashFront } from '../src/swash'
import { BREAKER_PERIOD } from '../src/breaker-profile'

test('sand follows the swash slope, time and retreat without accumulating history',()=>{
  const scene=new Scene()
  const beach=createBeach(scene)
  const terrain=scene.children.find(o=>o instanceof Mesh && o.geometry.hasAttribute('waterline')) as Mesh
  const {position,waterline}=terrain.geometry.attributes
  beach.update(4.9)
  const reference=waterline.array.slice()
  let trailing=false
  for(let i=0;i<position.count;i++){
    const x=position.getX(i)
    assert.ok(Math.abs(position.getY(i)-.16*(position.getZ(i)-6))<1e-5)
    if(Math.abs(x)>25)continue
    assert.ok(Math.abs(waterline.getX(i)-swashFront(x,4.9))<1e-5)
    assert.ok(waterline.getY(i)>=waterline.getX(i))
    if(waterline.getY(i)>waterline.getX(i)+.2)trailing=true
  }
  assert.ok(trailing)
  beach.update(.2)
  beach.update(4.9+BREAKER_PERIOD)
  assert.deepEqual(waterline.array,reference)
  beach.dispose()
  assert.equal(scene.children.length,0)
})
