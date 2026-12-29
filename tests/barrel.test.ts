import test from 'node:test'
import assert from 'node:assert/strict'
import {Mesh,Scene} from 'three/webgpu'
import {createSurfEffects} from '../src/surf-effects'
import {spitDrift} from '../src/surf-whitewater'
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
    profileColumn(a,0,x,profile,t)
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

test('the quarter-speed side view stays shoreward of the airborne lip through contact',()=>{
  const link=parsePreset(new URLSearchParams('scene=surf&camera=follow&speed=.25'))
  assert.equal(link.speed,.25)
  assert.equal(link.camera,'follow')
  for(let i=0;i<480;i++){
    const t=i/60
    const eye=barrelCamera(t,link.camera)
    const repeat=barrelCamera(t+8,link.camera)
    const profile=breakerProfile(eye.x,t)
    assert.ok(eye.z>profile.z+.8*profile.height||profile.phase>.7)
    assert.ok(Math.hypot(repeat.x-eye.x,repeat.z-eye.z)<1e-10)
  }
})

test('displaced air sends a plume through the opening during the barrel ride',()=>{
  const scene=new Scene(),effects=createSurfEffects(scene)
  const veil=scene.getObjectByName('Offshore wind and barrel mist')
  assert.ok(veil instanceof Mesh)
  const birth=veil.geometry.getAttribute('airSource'),velocity=veil.geometry.getAttribute('airDrift')
  const t=.1,eye=barrelCamera(t)
  const {wind,drag,life}=spitDrift
  let visible=0
  for(let i=0;i<birth.count;i++){
    const age=t+8*birth.getW(i)
    if(velocity.getX(i)<=20||age<=0||age>=life)continue
    const d=(1-Math.exp(-drag*age))/drag
    const x=birth.getX(i)+velocity.getX(i)*d+wind[0]*(age-d)
    const y=birth.getY(i)+velocity.getY(i)*d+wind[1]*(age-d)
    const z=birth.getZ(i)+velocity.getZ(i)*d+wind[2]*(age-d)
    if(x>eye.x+1&&Math.abs(y-eye.y)<.7&&Math.abs(z-eye.z)<.7)visible++
  }
  assert.ok(visible>=4)
  effects.dispose()
})
