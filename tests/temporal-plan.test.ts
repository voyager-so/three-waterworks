import {test} from 'node:test'
import assert from 'node:assert/strict'
import {temporalPlan} from '../scripts/temporal-plan'

test('manual captures keep the original orbit windows and timing',()=>{
  const p=temporalPlan()
  assert.deepEqual(p.ticks,[0,3,5,8,10,13,15,18,20,23])
  assert.deepEqual(p.regions.sun,{x:266,y:144,width:108,height:216})
})

test('capture-backed measurements use the actual tick offsets and viewport',()=>{
  const c={viewport:{width:1280,height:720},ticks:[45,50,55,60]}
  const p=temporalPlan(c,3)
  assert.deepEqual(p.ticks,[45,50,55])
  assert.deepEqual(p.regions.horizon,{x:0,y:224,width:1280,height:64})
  assert.equal(temporalPlan(c).ticks.length,4)
  for(const n of [2,5,3.5])assert.throws(()=>temporalPlan(c,n))
  assert.throws(()=>temporalPlan({...c,ticks:[1,2,2]}))
})
