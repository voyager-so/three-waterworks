import assert from 'node:assert/strict'
import test from 'node:test'
import {frameBudget,initialLevel} from '../demo/viewer-quality'

test('viewer starts conservatively on phones and integrated graphics',()=>{
  assert.equal(initialLevel(true,12,'apple'),'low')
  assert.equal(initialLevel(false,4,'nvidia'),'low')
  assert.equal(initialLevel(false,8,'intel'),'medium')
  assert.equal(initialLevel(false,12,'apple'),'high')
})

test('automatic quality ignores compilation and brief stalls but detects sustained slow frames',()=>{
  const budget=frameBudget()
  let now=1
  function frames(count:number,ms:number){
    let drops=0
    for(let i=0;i<count;i++)if(budget.sample(now+=ms))drops++
    return drops
  }
  assert.equal(frames(6,160),0)
  assert.equal(frames(44,33),0)
  assert.equal(frames(200,16),0)
  assert.equal(frames(1,2000),0)
  assert.equal(frames(200,16),0)
  budget.reset()
  assert.equal(frames(130,33),1)
  budget.reset()
  assert.equal(frames(100,33),0)
})
