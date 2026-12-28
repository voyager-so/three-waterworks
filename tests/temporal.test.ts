import test from 'node:test'
import assert from 'node:assert/strict'
import {temporalStats} from '../demo/temporal'

const row=(x:number)=>new Uint8ClampedArray([153,0,0,255,x,x,x,255])
test('irregular capture steps cancel a linear luminance ramp',()=>{
  const stats=temporalStats(2,1,{x:1,y:0,width:1,height:1})
  for(const t of [0,3,5,8,10])stats.push(row(t*20),t)
  const r=stats.read()
  assert.ok(r.rmsResidual<1e-5)
  assert.equal(r.jumpPercent,0)
  assert.ok(Math.abs(r.mean-104)<1e-6)
})
test('a bright flash triggers two jumps and a large residual',()=>{
  const stats=temporalStats(2,1,{x:1,y:0,width:1,height:1})
  assert.throws(()=>stats.read())
  stats.push(row(0),0)
  assert.throws(()=>stats.push(row(1),0))
  assert.throws(()=>stats.push(new Uint8ClampedArray(),1))
  stats.push(row(255),1)
  stats.push(row(0),2)
  const r=stats.read()
  assert.equal(r.jumpPercent,100)
  assert.ok(Math.abs(r.rmsResidual-255)<1e-5)
})
