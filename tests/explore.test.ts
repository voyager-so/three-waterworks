import test from 'node:test'
import assert from 'node:assert/strict'
import {PerspectiveCamera,Vector3} from 'three/webgpu'
import {createHelm} from '../src/helm'
import {sampleWaves} from '../src/waves'
import {createSailing} from '../demo/sailing'
import {createPassageHelm} from '../demo/passage'
import {auxiliary,destination,homeward} from '../demo/explore/course'
import {movement,stick} from '../demo/explore/input'
import {createPaddler} from '../demo/explore/paddle'
import {createWalker,walkable,type Shore} from '../demo/explore/walk'
import {createExplorer} from '../demo/explore/view'
import {testRenderer} from './frame-fixtures'

const sand=(_x:number,z:number)=>(z-9)*.15
const shore:Shore={sand,bed:sand,rocks:[]}

test('only supported destinations opt into explore',()=>{
  for(const id of ['sail','race','coast','night','rescue']){
    assert.equal(destination(id,'explore'),id)
    assert.equal(destination(id,null),undefined)
  }
  for(const id of ['reef','passage','constructor',''])assert.equal(destination(id,'explore'),undefined)
})

test('arrows and WASD share axes, touch has a radial dead zone and gamepad look is independent',()=>{
  const idle=stick(0,0)
  const keys=movement(new Set(['KeyW','KeyD','ShiftLeft']),idle)
  assert.deepEqual(keys,movement(new Set(['ArrowUp','ArrowRight','ShiftRight']),idle))
  assert.equal(keys.forward,1)
  assert.equal(keys.left,-1)
  assert.equal(keys.run,true)
  assert.deepEqual(stick(.08,.07),idle)
  const touch=movement(new Set(),stick(-3,-4))
  assert.ok(Math.abs(touch.forward-.8)<1e-8&&Math.abs(touch.left-.6)<1e-8&&touch.run)
  const pad=movement(new Set(),idle,{axes:[0,1,-1,0],buttons:[]} as unknown as Gamepad)
  assert.ok(pad.forward===-1&&pad.left===0&&pad.yaw>0)
})

test('walk follows the depth contour, slows, splashes and can back out',()=>{
  let splashes=0
  const w=createWalker(shore,()=>splashes++)
  w.pose.heading=Math.PI
  const step=(n:number,forward=1)=>{for(let i=0;i<n;i++)w.tick(forward,0,false)}
  step(60)
  const dry=12-w.pose.z
  step(60)
  const start=w.pose.z
  step(60)
  assert.ok(start-w.pose.z<dry*.8)
  step(300)
  assert.ok(w.pose.z>=6&&w.pose.z<6.05&&splashes>0)
  step(480,-1)
  assert.ok(w.pose.z>14&&w.pose.z<=18)
})

test('running cannot cross a boulder, a steep slope or a raised shelf',()=>{
  const boulder={...shore,rocks:[{x:3,z:9,radius:.5}]}
  const w=createWalker(boulder,()=>{})
  w.pose.heading=Math.PI
  for(let i=0;i<180;i++)w.tick(1,0,true)
  assert.ok(w.pose.z>=9.74&&w.pose.z<9.82)
  const steep=(x:number)=>.9*x
  assert.equal(walkable({sand:steep,bed:steep,rocks:[]},0,11),false)
  assert.equal(walkable({...shore,bed:()=>.48},1,11),false)
  assert.equal(walkable(shore,-18.01,9),false)
})

test('one input per fixed tick even with an uneven draw cadence',()=>{
  function replay(deltas:number[]){
    const view=createExplorer('coast',{shore,splash(){},cameraFloor:sand,elevation:()=>0,time:0})
    let reads=0,ticks=0
    for(const dt of deltas)view.advance(dt,()=>({
      forward:1,left:0,run:reads++>24,looking:true,pitch:0,yaw:.01,
    }),()=>ticks++)
    assert.equal(reads,60)
    assert.equal(ticks,60)
    return view.pose
  }
  assert.deepEqual(replay(Array(60).fill(1/60)),replay(Array(10).fill([.005,.045,.02,.03]).flat()))
})

test('paddle feathers at rest and brings the kayak back from both ends of the inlet',()=>{
  for(const throttle of [-1,1]){
    const boat=createPaddler(0,0,0)
    boat.input.throttle=throttle
    let peak=0,returned=false
    for(let i=0;i<1800;i++){
      boat.input.rudder=homeward('night',boat.pose,0)
      boat.tick()
      const r=Math.hypot(boat.pose.x,boat.pose.z)
      peak=Math.max(peak,r)
      if(peak>19&&r<18)returned=true
    }
    assert.ok(peak<26&&returned&&boat.reach>.9)
    boat.input.throttle=0
    for(let i=0;i<60;i++)boat.tick()
    assert.ok(boat.reach<.001)
  }
})

test('cutter and race helm arc inward under sustained full throttle',()=>{
  const cutter=createPassageHelm(()=>{}).pilot
  cutter.engage(0)
  cutter.input.throttle=1
  const race=createHelm({x:0,z:0,heading:0,speed:6},{bounds:115,maxSpeed:12})
  let cutterMax=0,raceMax=0
  for(let i=0;i<3600;i++){
    cutter.input.rudder=homeward('rescue',cutter.pose!,0)
    cutter.step(testRenderer,1/60)
    const c=cutter.pose!
    cutterMax=Math.max(cutterMax,Math.hypot(c.x,c.z))
    const p=race.step(testRenderer,1/60,{throttle:1,rudder:homeward('race',race.pose(),0)})
    raceMax=Math.max(raceMax,Math.hypot(p.x,p.z))
    assert.ok(!p.collision)
  }
  assert.ok(cutterMax>190&&cutterMax<280)
  assert.ok(raceMax>90&&raceMax<107)
})

test('sloop keeps steerage without touching the training boundary in gusts',()=>{
  const hull=createSailing((x,z,t)=>.87*sampleWaves(x,z,t,'reef'),{x:-3,z:-5},[])
  hull.pilot.engage()
  for(let i=0;i<3600;i++){
    const {time:t,motion:p}=hull
    hull.pilot.input.rudder=homeward('sail',p,1)
    hull.pilot.input.throttle=auxiliary(p,1)
    hull.tick(undefined,12*(1+.094*Math.sin(1.1*t)+.052*Math.sin(t*2.53+.7)))
    assert.equal(p.collision,false)
  }
})

test('a portrait look around keeps both ends of the kayak on screen',()=>{
  const camera=new PerspectiveCamera(66,390/844,.1,1100)
  const boat=createPaddler(0,0,0)
  const view=createExplorer('night',{
    pilot:{input:boat.input,pose:boat.pose,engage(){}},
    time:0,splash(){},cameraFloor:()=>.41,elevation:()=>0,
  })
  for(let i=0;i<72;i++){
    view.advance(1/60,()=>({forward:0,left:0,run:false,yaw:Math.PI/36,pitch:0,looking:true}),()=>{})
    view.place(camera)
    camera.updateMatrixWorld()
    for(const z of [-2.62,2.62]){
      const p=new Vector3(0,.24,z).project(camera)
      assert.ok(Math.abs(p.x)<.96&&Math.abs(p.y)<.96)
    }
  }
})

test('the sloop slides past a mooring without crossing its footprint',()=>{
  const rock={x:-2,z:10,radius:2.5}
  const boat=createSailing(undefined,{x:0,z:0},[rock])
  boat.pilot.engage()
  boat.pilot.input.throttle=1
  let hit=false
  for(let i=0;i<480;i++){
    boat.tick()
    const {x,z}=boat.center
    assert.ok(Math.hypot(x-rock.x,z-rock.z)>=rock.radius+4.1-1e-8)
    hit||=boat.motion.collision
  }
  assert.ok(hit&&boat.center.z>rock.z)
})
