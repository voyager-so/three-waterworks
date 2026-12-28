import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMooring } from '../demo/mooring'
import { sampleWaves } from '../src/waves'

test('moored marks agree at fixed instants across display rates and repeated frames',()=>{
  for(const fps of [24,30,60,90,120,144]){
    const probe=createMooring(6,-10.5,'storm')
    const reference=createMooring(6,-10.5,'storm')
    for(let second=0;second<4;second++){
      for(let f=0;f<fps;f++)probe(second+f/fps)
      for(let f=0;f<120;f++)reference(second+f/120)
      const expected=reference(second+1)
      assert.deepEqual(probe(second+1),expected)
      assert.deepEqual(probe(second+1),expected)
    }
    assert.deepEqual(probe(0),createMooring(6,-10.5,'storm')(0))
  }
})

test('a ballasted mark follows swell with bounded, nonzero lag',()=>{
  for(const style of ['reef','storm','sunset'] as const){
    const probe=createMooring(-7,4,style)
    let squares=0,sum=0
    for(let i=0;i<1800;i++){
      const t=i/60
      const {y,rx,rz}=probe(t)
      const error=y-sampleWaves(-7,4,t,style)
      squares+=error*error
      sum+=error
      assert.ok(Math.abs(error)<.45&&Math.max(Math.abs(rx),Math.abs(rz))<.48)
    }
    const rms=Math.sqrt(squares/1800)
    assert.ok(rms>.005&&rms<.09&&Math.abs(sum/1800)<.015)
  }
})
