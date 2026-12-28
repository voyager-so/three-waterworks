import assert from 'node:assert/strict'
import test from 'node:test'
import {stepCapture} from '../demo/step-capture'

test('bound pending steps without introducing extra render events',async()=>{
  for(const count of [0,1,4,5,12,24,53,75,98]){
    let pending=0,done=0,draws=0,fences=0
    await stepCapture(count,()=>{
      assert.equal(draws,0)
      pending++
      assert.ok(pending<=4)
    },()=>{
      assert.equal(done+pending,count)
      draws++
    },async()=>{
      await Promise.resolve()
      done+=pending
      pending=0
      fences++
    })
    assert.equal(fences,Math.max(1,Math.ceil(count/4)))
    assert.equal(done,count)
    assert.equal(draws,1)
  }
})
test('a failed queue fence stops the capture before drawing',async()=>{
  let ticks=0
  await assert.rejects(stepCapture(6,()=>ticks++,()=>assert.fail(),async()=>{throw Error('device lost')}),/device lost/)
  assert.equal(ticks,4)
  await assert.rejects(stepCapture(-1,()=>assert.fail(),()=>assert.fail(),async()=>{}),RangeError)
})
