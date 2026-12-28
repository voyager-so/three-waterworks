import { testRenderer as renderer } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene } from 'three/webgpu'
import { cascadeConfig, impactZ } from '../src/cascade-config'
import { createCascadeEffects } from '../src/cascade-effects'

test('discharge changes coverage without shifting the ballistic impact point',()=>{
  assert.ok(Math.abs(impactZ(cascadeConfig()))<.02)
  for(const flow of [.25,1,1.5]){
    const config=cascadeConfig({height:19.62,lipZ:-3,speed:2,discharge:flow})
    assert.equal(impactZ(config),1)
  }
  for(const invalid of [{height:0},{speed:-1},{width:NaN},{lipZ:Infinity},{discharge:.249},{discharge:1.51}]){
    assert.throws(()=>cascadeConfig(invalid),RangeError)
  }
})

test('cascade emitters seek, toggle independently and dispose cleanly',()=>{
  const scene=new Scene()
  const fx=createCascadeEffects(scene,{speed:0,lipZ:3})
  assert.equal(scene.children.length,4)
  assert.ok(scene.children.every(child=>child.position.z===3))
  fx.update(12,false,1,1.5)
  const hidden=scene.children.filter(child=>!child.visible)
  assert.equal(hidden.length,2)
  fx.update(0,true,0,.25)
  assert.ok(scene.children.every(child=>child.visible===hidden.includes(child)))
  assert.throws(()=>fx.update(0,true,1,1.51),RangeError)
  assert.throws(()=>fx.update(NaN),RangeError)
  fx.dispose()
  fx.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>fx.update(0),/disposed/)
})

import { createCascade, createInteractionField } from '../src'

test('the cascade drives the actual landing line and leaves the pool independently usable',()=>{
  const scene=new Scene()
  const pool=createInteractionField({size:32})
  const fall=createCascade(scene,{height:19.62,lipZ:-3,speed:2,width:6})
  let impulse:number[]=[]
  const original=pool.setInflow.bind(pool)
  pool.setInflow=(...args)=>{original(...args);impulse=args}
  fall.update(renderer,2,{spray:true,foam:1,discharge:.45})
  fall.drive(pool)
  assert.deepEqual(impulse,[0,1,6,.45])
  fall.drive(pool,{discharge:1.35})
  assert.deepEqual(impulse,[0,1,6,1.35])
  assert.throws(()=>fall.drive(pool,{discharge:1.8}),RangeError)
  fall.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>fall.drive(pool),/disposed/)
  pool.setInflow(0,1,6,0)
  pool.dispose()
})
