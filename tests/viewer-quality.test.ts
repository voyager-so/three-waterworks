import assert from 'node:assert/strict'
import test from 'node:test'
import {frameBudget,initialLevel,tierRatio} from '../demo/viewer-quality'

test('viewer starts conservatively on phones and integrated graphics',()=>{
  assert.equal(initialLevel(true,12,'apple'),'medium')
  assert.equal(initialLevel(true,4,'apple'),'medium')
  const chrome='Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 CriOS/159.0 Mobile/15E148 Safari/604.1'
  assert.equal(initialLevel(true,4,'apple',chrome),'high')
  assert.equal(initialLevel(true,8,'qualcomm','Mozilla/5.0 (Linux; Android 16; Pixel 10)'),'medium')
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

test('tier caps separate desktop workloads and retain the small-screen pixel budget',()=>{
  for(const [width,height,expected] of [[1920,1080,[1,.70,.50,.39]],[390,844,[1,.96,.76,.55]]] as const){
    const levels=['high','medium','low','minimum'] as const
    assert.deepEqual(levels.map(level=>tierRatio(level,1,width,height)),expected)
    for(const level of levels)assert.ok(tierRatio(level,.65,width,height)<=.65)
  }
})

test('sustained 45 fps steps down once and 50 or 60 Hz displays hold',()=>{
  function drops(slow:number,after:number){
    const budget=frameBudget()
    let now=0,count=0
    for(let frame=0;frame<900;frame++){
      // Light jitter around each display's refresh.
      now+=1000/(count?after:slow)+(frame%2?.3:-.3)
      if(budget.sample(now))count++
    }
    return count
  }
  assert.equal(drops(45,59.94),1)
  assert.equal(drops(50,50),0)
  assert.equal(drops(59.94,59.94),0)
})
