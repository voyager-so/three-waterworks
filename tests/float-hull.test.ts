import assert from 'node:assert/strict'
import test from 'node:test'
import { BoxGeometry, Group } from 'three/webgpu'
import { createFloat } from '../src/index.js'

const still=()=>({height:0})
const tick=1/120
function barge(y=0,roll=0,damped=false){
  const root=new Group()
  root.position.y=y
  root.rotation.z=roll
  const proxy=new BoxGeometry(2,1,4)
  const hull=createFloat(root,{hull:proxy,mass:4000,dragCoefficient:0, hullDamping:{linear:damped?2:0,angular:0}})
  proxy.dispose()
  return {root,hull}
}

test('a box floats at the Archimedean draft and trims with its centre of mass',()=>{
  const {root,hull}=barge()
  for(let i=0;i<120;i++)hull.step(tick,still)
  assert.ok(Math.abs(root.position.y)<1e-10)
  assert.ok(Math.abs(hull.pressure(still)!.volume-4)<1e-10)
  assert.equal(hull.worldPontoons().length,0)
  const ballast=new Group()
  const proxy=new BoxGeometry(2,1,4)
  proxy.translate(0,.07,-.15)
  const trimmed=createFloat(ballast,{hull:proxy,mass:4000,hullDamping:{linear:3,angular:3}})
  proxy.dispose()
  for(let i=0;i<2400;i++)trimmed.step(tick,still)
  assert.ok(ballast.rotation.x>0.035&&ballast.rotation.x<.07)
  assert.ok(Math.abs(trimmed.pressure(still)!.volume-4)<.001)
})

test('initial roll stiffness agrees with metacentric height',()=>{
  const heel=.001
  const {hull}=barge(0,heel)
  const gm=4*2**3/12/4-.25
  const expected=-4000*9.81*gm*heel
  assert.ok(Math.abs(hull.pressure(still)!.torque.z/expected-1)<.001)
})

test('free heave period and damping agree with the small-amplitude solution',()=>{
  const period=2*Math.PI*Math.sqrt(4000/(1000*9.81*8))
  const duration=Math.round(period/tick)
  for(const damped of [false,true]){
    const {hull,root}=barge(.025,0,damped)
    for(let i=0;i<duration;i++)hull.step(tick,still)
    const expected=.025*Math.exp(damped?-.5*period:0)
    assert.ok(Math.abs(root.position.y/expected-1)<.05)
    assert.ok(Math.abs(hull.velocity.y)<.012)
  }
})

test('moving the centre of mass changes whether a heeled hull capsizes or rights',()=>{
  for(const [ballast,initial,expected] of [[.28,1.48,0],[-.32,.16,Math.PI]]){
    const root=new Group()
    root.rotation.z=initial
    const proxy=new BoxGeometry(1.6,1,2.6).translate(0,ballast,0)
    const hull=createFloat(root,{hull:proxy,mass:2000,hullDamping:{linear:2,angular:3}})
    proxy.dispose()
    for(let i=0;i<2400;i++)hull.step(tick,still)
    assert.ok(Math.abs(Math.abs(root.rotation.z)-expected)<.001)
    assert.ok(Math.abs(hull.pressure(still)!.volume-2)<.001)
  }
})
