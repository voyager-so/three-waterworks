import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {Scene} from 'three/webgpu'
import {createBreaker} from '../src/breaker'
import {breakerLip,breakerProfile, BREAKER_EXTENT, BREAKER_PERIOD} from '../src/breaker-profile'

test('breaker peels in +X, wraps continuously in height and has hidden ends',()=>{
  for(let i=-26;i<=26;i++){
    for(let tick=-32;tick<32;tick++){
      const t=tick/4
      const a=breakerProfile(i,t),b=breakerProfile(i,t+BREAKER_PERIOD)
      assert.ok(a.curl>=0&&a.curl<=1)
      assert.ok(a.phase>=0&&a.phase<1)
      assert.ok(a.height>=0&&a.height<=3)
      assert.ok(Math.abs(a.height-b.height)<1e-12)
      assert.ok(Math.abs(a.z-b.z)<1e-12)
      if(Math.abs(i)===BREAKER_EXTENT)assert.equal(a.height,0)
    }
  }
  assert.ok(breakerProfile(-8,0).phase>breakerProfile(8,0).phase)
  const start=(1-.56)*BREAKER_PERIOD
  assert.ok(breakerProfile(0,start-1e-4).height<1e-5)
  assert.ok(breakerProfile(0,start+1e-4).height<1e-5)
})

test('lip overturns, plunges and decays before runup',()=>{
  const crest=breakerProfile(0,0)
  const lip=breakerLip(0,0)
  assert.ok(lip.z>crest.z+1)
  assert.ok(lip.y<crest.height && lip.y>1.7)
  const impact=breakerLip(0,.11*BREAKER_PERIOD)
  assert.ok(impact.y<.3&&impact.z>lip.z)
  const bore=breakerLip(0,.34*BREAKER_PERIOD)
  assert.ok(bore.z>3.5&&bore.height<.3)
})

test('breaker handles rewinds, bad controls and cleanup',()=>{
  const scene=new Scene()
  const wave=createBreaker(scene)
  assert.equal(scene.children.length,1)
  wave.update(1,0)
  wave.update(-1,2)
  assert.throws(()=>wave.update(NaN),RangeError)
  assert.throws(()=>wave.update(1,Infinity),RangeError)
  wave.dispose()
  assert.equal(scene.children.length,0)
})

test('the breaker draws a second strip only across the cycle seam',()=>{
  const wave=createBreaker(new Scene())
  const {geometry}=wave.mesh
  const count=geometry.index!.count
  for(const t of [0,3.5,-4.5,8,0]){
    wave.update(t)
    assert.equal(geometry.drawRange.count,t===3.5||t===-4.5?count:count/2)
  }
  wave.dispose()
})
