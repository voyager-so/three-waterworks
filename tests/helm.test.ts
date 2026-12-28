import { testRenderer as renderer } from './frame-fixtures'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHelm, type HelmPose } from '../src/helm'
import { coast, type Rock } from '../demo/assets-coast'
import { route } from '../demo/scenery'

const start={x:0,z:0,heading:0,speed:0}
const forward={throttle:1,rudder:0}
const coastInput={throttle:0,rudder:0}
const buoys=[[-7,4],[6,-10.5],[1,-13]].map(([x,z])=>({x,z,radius:.42}))

function check(x:number,z:number,heading:number,rocks:Rock[],bounds=22){
  const fx=Math.sin(heading),fz=Math.cos(heading)
  const edge=Math.max(Math.abs(x-2.45*fx),Math.abs(x+2.32*fx),Math.abs(z-2.45*fz),Math.abs(z+2.32*fz))
  assert.ok(edge+.76<=bounds)
  for(const rock of rocks){
    const u=Math.min(2.32,Math.max(-2.45,(rock.x-x)*fx+(rock.z-z)*fz))
    if(Math.hypot(x+u*fx-rock.x,z+u*fz-rock.z)<rock.radius+.76)assert.fail('swept hull penetration')
  }
}
function sweep(a:HelmPose,b:HelmPose,rocks:Rock[]){
  assert.ok(b.speed>=0&&b.speed<=8&&Math.abs(b.yawRate)<=1.26)
  assert.ok(Math.hypot(a.x-b.x,a.z-b.z)<=.14)
  for(let j=1;j<=3;j++){
    const u=j/3
    check(a.x+u*(b.x-a.x),a.z+u*(b.z-a.z),a.heading+u*(b.heading-a.heading),rocks)
  }
}

test('fixed stepping gives the same result at common frame rates',()=>{
  function run(hz:number){
    const helm=createHelm(start,{rocks:buoys})
    for(const [throttle,rudder] of [[1,0],[1,.36],[.8,-.2],[0,1],[-1,0],[.5,-.8]]){
      for(let i=0;i<2*hz;i++)helm.step(renderer,1/hz,{throttle,rudder})
    }
    return helm.pose()
  }
  for(const hz of [1,24,30,59,60,90,144,240])assert.deepEqual(run(hz),run(120))
})

test('brake never reverses, passive drag and pivot steering work at rest',()=>{
  const helm=createHelm(start)
  let p=helm.step(renderer,1,forward)
  assert.ok(p.speed>2 && p.z>0 && p.vx===0)
  assert.ok(helm.step(renderer,.5,coastInput).speed<p.speed)
  p=helm.step(renderer,1,{throttle:-1,rudder:0})
  assert.equal(p.speed,0)
  const turning=helm.step(renderer,1,{throttle:0,rudder:1})
  assert.equal(turning.z,p.z)
  assert.ok(turning.heading>.5)
  assert.ok(helm.step(renderer,.5,forward).vx>0)
})

test('full speed impact halts at a tiny obstacle and steering can escape',()=>{
  const tiny={x:0,z:5,radius:.01}
  const helm=createHelm({...start,speed:8},{rocks:[tiny]})
  tiny.x=50
  const hit=helm.step(renderer,1,forward)
  assert.ok(hit.collision&&hit.speed<1e-8)
  assert.ok(hit.z>1.7&&hit.z<1.92)
  for(let j=0;j<4;j++)helm.step(renderer,1,{throttle:0,rudder:1})
  assert.ok(helm.step(renderer,1,forward).z<1)
})

test('rejects invalid geometry, starts and inputs, bounds long pauses',()=>{
  for(const bad of [0,NaN,-.1,Infinity])assert.throws(()=>createHelm(start,{rocks:[{x:10,z:0,radius:bad}]}),RangeError)
  assert.throws(()=>createHelm(start,{rocks:[{x:0,z:2.6,radius:.14}]}),RangeError)
  assert.throws(()=>createHelm({...start,z:21}),RangeError)
  assert.throws(()=>createHelm({...start,speed:9}),RangeError)
  assert.throws(()=>createHelm(start,{bounds:2}),RangeError)
  const helm=createHelm(start)
  assert.throws(()=>helm.step(renderer,-1,forward),RangeError)
  assert.throws(()=>helm.step(renderer,.3,{throttle:1,rudder:NaN}),RangeError)
  assert.deepEqual(helm.step(renderer,300,{throttle:20,rudder:0}),createHelm(start).step(renderer,1,forward))
})

test('the hull clears coastal rocks, buoys and chart edges under seeded steering',()=>{
  let seed=991
  const random=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  for(const style of ['reef','storm','sunset'] as const){
    const {geometry,rocks}=coast(style)
    // Solver radii follow submerged rock. Allow for overhanging ledges.
    const chart=[...rocks.map(r=>({...r,radius:r.radius*1.8})),...buoys]
    geometry.dispose()
    let hits=0
    for(let j=0;j<24;j++){
      const {x,z,vx,vz}=route(2*Math.PI*j/(.72*24))
      const helm=createHelm({x,z,heading:Math.atan2(vx,vz),speed:Math.hypot(vx,vz)},{rocks:chart})
      let input=forward
      for(let i=0;i<900;i++){
        if(i%120===119)input={rudder:2*random()-1,throttle:random()<.14?-1:1}
        const a=helm.pose(),b=helm.step(renderer,1/120,input)
        sweep(a,b,chart)
        if(b.collision)hits++
      }
    }
    assert.ok(hits>300)
  }
})

test('higher terminal speed preserves the sweep against a small buoy',()=>{
  for(const maxSpeed of [0,12.1,NaN,Infinity])assert.throws(()=>createHelm(start,{maxSpeed}),RangeError)
  assert.throws(()=>createHelm({...start,speed:9},{maxSpeed:8}),RangeError)
  const rocks=[{x:0,z:97,radius:.44}]
  const helm=createHelm(start,{rocks,bounds:115,maxSpeed:12})
  let peak=0,hit=false
  for(let i=0;i<1200;i++){
    const p=helm.step(renderer,1/120,forward)
    peak=Math.max(peak,p.speed)
    check(p.x,p.z,p.heading,rocks,115)
    hit||=p.collision
  }
  assert.ok(peak>11.99&&peak<=12&&hit)
})
