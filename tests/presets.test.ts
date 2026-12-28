import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePreset,recordPreset } from '../demo/presets'

test('a study change drops hidden controls and retains capture settings',()=>{
  const p=new URLSearchParams('manual&clean&reflections=off&sky=sunset&camera=jets&scene=bath&jets=1&spray=on')
  assert.equal(parsePreset(p).camera,'jets')
  const next={camera:'follow',wake:false,lightning:true,speed:.5,foam:0,rain:.2}
  recordPreset(p,'storm',next)
  assert.deepEqual(parsePreset(p),next)
  assert.equal(p.get('scene'),'storm')
  assert.equal(p.get('reflections'),'off')
  assert.ok(p.has('manual')&&p.has('clean')&&!p.has('jets')&&!p.has('sky'))
})
test('ignore unavailable cameras and malformed toggles, clamp valid numbers',()=>{
  const p=new URLSearchParams('scene=reef&camera=jets&sky=other&spray=1&speed=Infinity&rain=NaN&foam=-5&flow=7&jets=&wake=off')
  assert.deepEqual(parsePreset(p),{foam:0,flow:1.5,wake:false})
  assert.deepEqual(parsePreset(new URLSearchParams('scene=offshore&camera=low&sky=day&spray=off')),{camera:'low',sky:'day',spray:false})
})

test('flume obstacle links round trip and do not persist into unrelated studies',()=>{
  const p=new URLSearchParams('scene=flume&layout=sluice')
  assert.deepEqual(parsePreset(p),{layout:'sluice'})
  p.set('layout','bogus')
  assert.deepEqual(parsePreset(p),{})
  recordPreset(p,'flume',{layout:'piles'})
  assert.deepEqual(parsePreset(p),{layout:'piles'})
  recordPreset(p,'tank',{})
  assert.ok(!p.has('layout'))
  p.set('layout','sill')
  assert.deepEqual(parsePreset(p),{})
})

test('the surface swim and manta camera are scoped to the reef dive',()=>{
  for(const camera of ['breach','manta']){
    const link=new URLSearchParams({scene:'dive',camera})
    assert.deepEqual(parsePreset(link),{camera})
    link.set('scene','reef')
    assert.deepEqual(parsePreset(link),{})
  }
})
