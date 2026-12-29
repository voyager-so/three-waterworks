import assert from 'node:assert/strict'
import test from 'node:test'
import { BoxGeometry, Group, Vector3 } from 'three/webgpu'
import { cargoCollider, cargoCollisions } from '../demo/cargo-motion'
import { createFloat } from '../src'

test('a side impact transfers linear momentum and rotates offset cargo',()=>{
  const a=new Group(),b=new Group()
  a.position.set(-.25,0,.52)
  b.position.set(.6,0,0)
  const proxy=new BoxGeometry(1,1,2)
  const first=createFloat(a,{hull:proxy,mass:50}),second=createFloat(b,{hull:proxy,mass:150})
  proxy.dispose()
  first.velocity.x=3.5
  const half=new Vector3(.5,.5,1)
  const check=cargoCollisions()
  let impacts=0
  check([cargoCollider(a,half,first),cargoCollider(b,half,second)],()=>{impacts++})
  assert.ok(first.velocity.x<3.5&&second.velocity.x>0)
  assert.ok(Math.abs(first.velocity.x*first.mass+second.velocity.x*second.mass-175)<1e-9)
  assert.ok(Math.abs(second.angularVelocity.y)>.02)
  assert.equal(impacts,1)
})

test('wet net follows the crate without changing displaced volume',async()=>{
  const {crate,lashedCrate}=await import('../demo/cargo-assets')
  const dry=crate(2.53,3),wet=lashedCrate(2.53)
  assert.deepEqual(wet.proxy.attributes.position.array,dry.proxy.attributes.position.array)
  assert.equal(wet.density,dry.density)
  const net=wet.geometry!
  assert.equal(net.attributes.cargoFinish.count,net.attributes.position.count)
  assert.ok(net.attributes.cargoFinish.array.every(v=>v===5))
  assert.ok(net.attributes.position.array.every(Number.isFinite))
  net.computeBoundingBox()
  const top=net.boundingBox!.max.y
  assert.ok(top>wet.half.y&&top<wet.half.y+.1)
  dry.proxy.dispose()
  wet.proxy.dispose()
  net.dispose()
})
