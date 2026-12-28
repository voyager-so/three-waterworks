import assert from 'node:assert/strict'
import test from 'node:test'
import { Group } from 'three/webgpu'
import { createHullContact } from '../src/index.js'

const box={kind:'box',halfSize:[.5,.5,.5]} as const

test('hull contact slots are recycled and stale registrations cannot remove them',()=>{
  const layer=createHullContact({capacity:1})
  const first=layer.add(new Group(),box)
  assert.throws(()=>layer.add(new Group(),box),/capacity/)
  first.remove()
  const next=layer.add(new Group(),box)
  first.remove()
  assert.equal(first.id,next.id)
  assert.throws(()=>layer.add(new Group(),box),/capacity/)
  assert.throws(()=>next.motion({x:Infinity,z:0}),/motion/)
  layer.dispose()
  layer.dispose()
  assert.throws(()=>layer.update(0),/disposed/)
})

test('a receding waterline sheds bounded downward droplets from the wet hull',()=>{
  const layer=createHullContact({capacity:1})
  const hull=new Group()
  layer.add(hull,box).motion({x:1,z:0})
  const drops:number[][]=[]
  const emit=(...value:number[])=>drops.push(value)
  layer.update(0,()=>.1,emit)
  assert.equal(drops.length,0)
  hull.position.y=.16
  layer.update(1/60,()=>.1,emit)
  assert.equal(drops.length,6)
  assert.ok(drops.every(([x,y,z,vx,vy,vz])=>
    Math.abs(x)>.5&&y>.14&&Math.abs(z)<.5&&vx>0&&vy<0&&vz===0))
  layer.update(1/60,()=>.1,emit)
  layer.update(0,()=>0,emit)
  assert.equal(drops.length,6)
  layer.dispose()
})

test('only relative plunges at the surface emit a ripple, with a trailing stroke for fast slip',()=>{
  const layer=createHullContact({capacity:1})
  const hull=new Group(),line=layer.add(hull,box)
  const drops:number[][]=[],wakes:number[][]=[]
  const pool={
    splash(...args:number[]){drops.push(args)},
    stroke(...args:number[]){wakes.push(args)},
  }
  const move=(x:number,y:number)=>{
    line.motion({x,y,z:0})
    line.disturb(pool,1/60,0)
  }
  move(0,0)
  hull.position.y=1
  move(1,-.7)
  hull.position.y=0
  move(0,.3)
  assert.deepEqual(drops,[])
  move(0,-.5)
  move(0,-.6)
  assert.equal(drops.length,1)
  assert.equal(wakes.length,0)
  for(let i=0;i<30;i++)move(0,.16)
  hull.position.y=1
  move(1,-.4)
  assert.equal(drops.length,1)
  hull.position.y=0
  move(1,-.4)
  assert.equal(drops.length,2)
  assert.equal(wakes.length,1)
  assert.ok(wakes[0][0]<0&&wakes[0][2]>0)
  layer.dispose()
})

test('contact diagnostics identify the failed setting and its limit',()=>{
  const layer=createHullContact()
  assert.throws(()=>layer.add(new Group(),box,{width:.2}),/width=0.2.*0.15/)
  assert.throws(()=>layer.add(new Group(),{kind:'ring',radius:.2,tube:.3}),/tube=0.3.*radius.*0.2/)
  assert.throws(()=>layer.add(new Group(),{kind:'box',halfSize:[.2,0,1]}),/halfSize\[1\]=0.*> 0/)
  layer.dispose()
})
