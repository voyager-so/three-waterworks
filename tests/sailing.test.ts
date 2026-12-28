import { testCamera as camera, makeTestRenderer } from './frame-fixtures'
import assert from 'node:assert/strict'
import test from 'node:test'
import {Matrix4,Scene,Vector3} from 'three/webgpu'
import {createHydrostatics} from '../src/hydrostatics'
import {sloopHull} from '../demo/sloop-hull'
import {createSailing,sloopCenter,sailingRadius} from '../demo/sailing'
import {createSailTrial} from '../demo/racing-sail'
import {sampleWaves} from '../src/waves'

test('closed sailboat at the design waterline is in static equilibrium',()=>{
  const geometry=sloopHull()
  const hydro=createHydrostatics(geometry)
  geometry.dispose()
  assert.equal(hydro.vertexCount,110)
  const sample=hydro.evaluate(new Matrix4(),sloopCenter,()=>0,{density:1025})
  assert.ok(Math.abs(sample.force.y/9.81-1919.015)<.002)
  assert.ok(sample.torque.length()<1e-4)
})

test('the sailboat rights itself after a crosswind gust',()=>{
  const boat=createSailing()
  boat.pilot.engage()
  boat.motion.speed=boat.motion.vx=boat.motion.vz=0
  for(let i=0;i<240;i++)boat.tick(undefined,10)
  assert.ok(Math.abs(boat.rotation.z)>.07)
  for(let i=0;i<600;i++)boat.tick(undefined,0)
  assert.ok(Math.abs(boat.rotation.z)<.004)
  assert.ok(Math.abs(boat.center.y+.02)<.001)
})

test('two circuits stay inside the wake patch, with stable free motion after helm handoff',()=>{
  const boat=createSailing()
  const h=(x:number,z:number)=>sampleWaves(x,z,boat.time,'reef')*1.21
  let high=0,peak=0,contacts=0
  for(let i=0;i<60*76;i++){
    boat.tick(h,8*(1+.13*Math.sin(boat.time*.7)))
    const {center,rotation,motion}=boat
    if(motion.collision)contacts++
    high=Math.max(high,Math.abs(center.y))
    peak=Math.max(peak,Math.abs(rotation.z))
    assert.ok(Number.isFinite(motion.speed))
  }
  assert.ok(boat.motion.heading>4*Math.PI&&contacts===0)
  assert.ok(high>.04&&high<.65&&peak>.14&&peak<.89)
  const helm=boat.pilot
  const previous=boat.matrix.clone()
  helm.engage()
  assert.deepEqual(boat.matrix,previous)
  helm.input.throttle=1
  for(let i=0;i<60*22;i++)boat.tick(h,12)
  assert.ok(Math.hypot(boat.center.x,boat.center.z)<=sailingRadius+1e-6)
  assert.ok(Math.abs(boat.rotation.x)<.4&&Math.abs(boat.rotation.z)<1.2)
})

const swell=(x:number,z:number,t:number)=>sampleWaves(x,z,t,'reef')*1.21
const gust=(t:number)=>12*(1+.094*Math.sin(1.1*t)+.052*Math.sin(t*2.53+.7))

test('displacement and pressure sampler match the visible phase with one solve per tick',()=>{
  let calls=0
  const hull=createSailing((x,z,t)=>{calls++;return swell(x,z,t)})
  const g=sloopHull(),hydro=createHydrostatics(g)
  g.dispose()
  const h=(x:number,z:number)=>swell(x,z,hull.time)
  assert.equal(calls,hydro.vertexCount)
  for(let i=0;i<600;i++){
    const expected=hydro.evaluate(hull.matrix,hull.center,h)
    assert.equal(hull.stats.displacement,expected.volume)
    assert.equal(hull.stats.wetArea,expected.wetArea)
    assert.equal(hull.elevation(1,3),h(1,3))
    calls=0
    hull.tick(undefined,gust(hull.time))
    assert.equal(calls,hydro.vertexCount)
  }
})

test('yaw-aligned moments match projected world torques during gusts and heel',()=>{
  const hull=createSailing(swell)
  const g=sloopHull(),hydro=createHydrostatics(g)
  g.dispose()
  const {motion:m,rotation:r,sail,stats}=hull
  hull.pilot.engage()
  hull.pilot.input.rudder=hull.pilot.input.throttle=1
  let peak=0
  for(let i=0;i<1200;i++){
    const {torque,wetArea}=hydro.evaluate(hull.matrix,hull.center,hull.elevation,{density:1025})
    const right=new Vector3(Math.cos(r.y),0,-Math.sin(r.y))
    const forward=new Vector3(Math.sin(r.y),0,Math.cos(r.y))
    const heel=new Vector3(0,0,1).applyEuler(r)
    const up=new Vector3(0,1,0).applyEuler(r)
    const leeway=right.x*m.vx+right.z*m.vz
    const keel=-(820+1770*Math.abs(m.speed)+2100*Math.abs(leeway))*leeway*Math.min(1,wetArea/6)
    hull.tick(undefined,gust(hull.time))
    const load=right.clone().multiplyScalar(sail.side).addScaledVector(forward,sail.drive)
    torque.add(up.clone().multiplyScalar(4.01).cross(load))
    torque.add(up.multiplyScalar(-.78).cross(right.clone().multiplyScalar(keel)))
    assert.ok(Math.abs(torque.dot(right)-stats.pitchMoment)<1e-8)
    assert.ok(Math.abs(torque.dot(heel)-stats.heelMoment)<1e-8)
    peak=Math.max(peak,Math.abs(r.z))
  }
  assert.ok(peak>.35&&peak<1.2)
})

test('sustained boundary contact removes outward speed without roll runaway',()=>{
  const hull=createSailing(swell)
  hull.pilot.engage()
  hull.pilot.input.throttle=1
  let contact=0,longest=0
  for(let i=0;i<60*40;i++){
    hull.tick(undefined,gust(hull.time))
    const {center:c,motion:m,rotation:r}=hull
    if(m.collision){
      longest=Math.max(longest,++contact)
      assert.ok(m.vx*c.x+m.vz*c.z<1e-8)
    }else contact=0
    assert.ok(Math.hypot(c.x,c.z)<=sailingRadius+1e-8)
    assert.ok(Math.abs(r.z)<1.2&&Math.abs(r.x)<.4&&Math.abs(c.y)<.7)
  }
  assert.ok(longest>60*20)
})

test('course, HUD and wake pressure use the same clock across uneven render intervals',()=>{
  const scene=new Scene(),trial=createSailTrial(scene,false)
  const controller=createSailing(swell)
  const ocean=trial.ocean!
  let calls=0,ripples=0
  const renderer=makeTestRenderer(passes=>{
    if(Array.isArray(passes)&&passes[0].name==='Ripple evolution'){
      // Count the two evolutions in the shared compute pass.
      ripples+=passes.filter(p=>p.name==='Ripple evolution').length
    }else calls++
  })
  const original=ocean.simulation.setPressureHull.bind(ocean.simulation)
  ocean.simulation.setPressureHull=(pose,options)=>{
    const h=options?.elevation
    controller.tick(undefined,gust(controller.time))
    assert.ok(h&&pose)
    assert.equal(h(pose.elements[12],pose.elements[14]),controller.elevation(pose.elements[12],pose.elements[14]))
    original(pose,options)
  }
  try{
    for(let i=0;i<30;i++)for(const d of [.005,.045,.027,.023]){
      trial.step(renderer,d,true,1.5,camera)
      assert.equal(controller.time,trial.time)
      assert.equal(ocean.time,trial.time)
      assert.deepEqual(trial.boat(),controller.motion)
      assert.ok(trial.readings!().includes((controller.stats.displacement*1.025).toFixed(2)+' t'))
    }
    assert.equal(calls,180)
    assert.equal(ripples,2*180)
  }finally{trial.dispose()}
  assert.equal(scene.children.length,0)
})
