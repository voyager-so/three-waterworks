import {test} from 'node:test'
import assert from 'node:assert/strict'
import {breachView} from '../demo/breach'
import {lensClock} from '../src/wet-lens'

test('surface swim emerges once per lap, drains and submerges again even in swell',()=>{
  const clock=lensClock()
  const exits:number[]=[]
  let age=-1
  for(let tick=0;tick<=960;tick++){
    const t=tick/60
    const height=(x:number,z:number)=>Math.sin(1.5*t+x+z*.33)*.46
    const eye=breachView(t,height)
    const next=clock.track(t,eye.y-height(eye.x,eye.z))
    if(age<0&&next>=0)exits.push(tick)
    if(tick%480===145)assert.ok(next>.8&&next<1)
    if(tick%480===300)assert.equal(next,-1)
    age=next
    assert.ok(Math.abs(eye.x)<1.2&&eye.z>=1.67&&eye.z<=6.73)
  }
  assert.deepEqual(exits,[91,571])
})

import {Scene,Vector3} from 'three/webgpu'
import {mantaCamera,mantaPeriod,mantaPose,createManta} from '../demo/manta'
import {float} from 'three/tsl'

test('manta camera tracks the animal from within the submerged lane',()=>{
  const eye=new Vector3(),target=new Vector3()
  for(let i=0;i<360;i++){
    const t=i*mantaPeriod/360
    const p=mantaPose(t)
    mantaCamera(t,eye,target)
    assert.ok(Math.hypot(p.x-target.x,p.y-target.y,p.z-target.z)<1.5)
    assert.ok(eye.y<-.48&&eye.y>-3&&eye.distanceTo(target)>3)
  }
})

test('the manta can seek to an earlier pose and release all owned geometry',()=>{
  const scene=new Scene()
  const m=createManta(scene,()=>float(1))
  const start=m.center.clone()
  m.update(1)
  assert.ok(start.distanceTo(m.center)>.5)
  assert.ok(Math.abs(m.forward.length()-1)<1e-6)
  m.update(0)
  assert.deepEqual(m.center,start)
  assert.throws(()=>m.update(NaN))
  m.dispose();m.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>m.update(1),/disposed/)
})
