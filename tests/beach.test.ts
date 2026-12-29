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
  let trailing=false,berm=false
  for(let i=0;i<position.count;i++){
    const x=position.getX(i),z=position.getZ(i)
    const relief=position.getY(i)-.16*(z-6)
    // The wet slope extends beyond maximum run-up. The planted berm
    // rises inland, then the terrain rolls away at the sides and back.
    if(Math.abs(x)<=26.2&&z<=10)assert.ok(Math.abs(relief)<1e-5)
    else if(Math.abs(x)>31.9||z===20)assert.ok(relief<-1)
    else if(z>10&&relief>.5)berm=true
    else assert.ok(Number.isFinite(relief))
    if(Math.abs(x)>25)continue
    assert.ok(Math.abs(waterline.getX(i)-swashFront(x,4.9))<1e-5)
    assert.ok(waterline.getY(i)>=waterline.getX(i))
    if(waterline.getY(i)>waterline.getX(i)+.2)trailing=true
  }
  assert.ok(trailing&&berm)
  beach.update(.2)
  beach.update(4.9+BREAKER_PERIOD)
  assert.deepEqual(waterline.array,reference)
  beach.dispose()
  assert.equal(scene.children.length,0)
})
