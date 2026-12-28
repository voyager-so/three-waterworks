import test from 'node:test'
import assert from 'node:assert/strict'
import { createHoverCourse, sortie } from '../demo/hover-course'

test('the hoist course supplies analytic velocity through reversals',()=>{
  for(let i=0;i<=400;i++){
    const t=i/10,h=.00001
    const pose=sortie(t),before=sortie(t-h),after=sortie(t+h)
    assert.ok(Math.abs(pose.vx-(after.x-before.x)/(2*h))<1e-8)
    assert.ok(Math.abs(pose.vz-(after.z-before.z)/(2*h))<1e-8)
  }
})
test('station keeping and cable clearance survive hard lever reversals across frame rates',()=>{
  const a=createHoverCourse(),b=createHoverCourse()
  for(let i=0;i<2400;i++){
    const t=(i+1)/30
    const lever=i%360<180?.25:1.5
    const pose=a.advance(t,1/30,lever)
    b.advance(t-1/60,1/60,lever)
    const next=b.advance(t,1/60,lever)
    assert.ok(Math.abs(pose.hub.y-next.hub.y)<1e-11)
    assert.ok(pose.hub.y>=6.68&&pose.hub.y<=16.32)
    assert.ok(pose.length>=1.15&&pose.hub.y-pose.length-1.62>.93999)
  }
})
