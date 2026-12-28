import test from 'node:test'
import assert from 'node:assert/strict'
import {barrelCamera} from '../demo/barrel'
import {breakerProfile} from '../src/breaker-profile'
import {profileColumn,stride} from '../src/breaker-shape'
import {parsePreset} from '../demo/presets'

test('the barrel shot clears the plunging lip, has no wrap discontinuity and seeks with the phase slider',()=>{
  const a=new Float32Array(4*stride)
  let previous=barrelCamera(-4)
  for(let k=-480;k<=480;k++){
    const t=k/120
    const {x,y,z}=barrelCamera(t)
    const repeat=barrelCamera(t+8)
    assert.ok(Math.hypot(repeat.x-x,repeat.y-y,repeat.z-z)<1e-10)
    assert.ok(Math.hypot(previous.x-x,previous.y-y,previous.z-z)<.25)
    previous={...previous,x,y,z}
    const profile=breakerProfile(x,t)
    profileColumn(a,0,x,profile)
    for(let j=4;j<76;j+=12)for(let l=0;l<=24;l++){
      const f=l/24,u=1-f
      const point=(i:number)=>a[i]*u**3+3*u*u*f*a[i+4]+3*u*f*f*a[i+8]+a[i+12]*f**3
      assert.ok(Math.hypot(point(j)-z,point(j+1)-y)>.26,'camera too close at '+t)
    }
  }
  assert.equal(parsePreset(new URLSearchParams('scene=surf&camera=barrel')).camera,'barrel')
  assert.equal(parsePreset(new URLSearchParams('scene=reef&camera=barrel')).camera,undefined)
})

test('breaker phase is confined to the surf preset',()=>{
  assert.equal(parsePreset(new URLSearchParams('scene=surf&phase=.61')).phase,.61)
  assert.equal(parsePreset(new URLSearchParams('scene=reef&phase=.61')).phase,undefined)
})
