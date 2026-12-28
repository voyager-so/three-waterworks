import assert from 'node:assert/strict'
import test from 'node:test'
import { cove,incoming,tidalBed,tidalState } from '../demo/tidal-bed'
import { riverTimeStep } from '../src/river-solver'

test('the cove bed agrees with solver centres and the open ocean remains stable through a wave cycle',()=>{
  const a=tidalState()
  const {width,height,dx}=cove
  for(let i=0;i<width*height;i++){
    const x=(i%width+.5-width/2)*dx,z=(Math.floor(i/width)+.5-height/2)*dx
    assert.equal(Math.fround(tidalBed(x,z)),a[4*i+3])
    if(i>=(height-1)*width)assert.equal(a[4*i],0)
  }
  for(const amplitude of [.25,1,1.5]){
    for(const phase of [0,1.7,3.4,5.1]){
      const {stage,speed}=incoming(phase,amplitude)
      assert.ok(riverTimeStep(a,{...cove,inletStage:stage,inletSpeed:speed,outletClosed:true})>1/120)
      assert.ok(Math.abs(incoming(phase+6.8,amplitude).speed-speed)<1e-8)
    }
  }
})
