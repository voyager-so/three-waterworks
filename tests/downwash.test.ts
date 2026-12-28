import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ComputeNode,WebGPURenderer } from 'three/webgpu'
import { createInteractionField } from '../src/interaction'
import { downwashFootprint, sampleDownwash } from '../src/ocean/downwash'

const hover={x:100,z:-50,vx:0,vz:0,height:7}

test('an elevated jet expands and loses speed, a translating rotor leaves the footprint behind',()=>{
  const low=downwashFootprint(hover,0)
  const high=downwashFootprint({...hover,height:16},0)
  assert.ok(low.radius>5&&low.radius<6.7)
  assert.ok(high.radius>low.radius&&high.width>low.width&&high.airSpeed<low.airSpeed)
  assert.ok(Math.abs(low.radius*low.airSpeed-high.radius*high.airSpeed)<1e-9)
  const moving=downwashFootprint({...hover,vx:7,vz:-6},0)
  assert.ok(moving.x<hover.x&&moving.z>hover.z&&moving.pressure<low.pressure)
  const zero=downwashFootprint({...hover,intensity:0},1)
  assert.ok(Object.values(sampleDownwash(zero,zero.x+5,zero.z)).every(v=>v===0))
  assert.ok(Object.values(sampleDownwash(low,low.x+100,low.z)).every(v=>v===0))
})

test('the surface jet shears outward around a quiescent eye',()=>{
  const f=downwashFootprint(hover,.78)
  const centre=sampleDownwash(f,f.x,f.z)
  assert.equal(centre.airSpeed,0)
  assert.equal(centre.foam,0)
  let total=0,peak=0
  for(let i=0;i<100;i++){
    const x=Math.cos(i),z=Math.sin(i)
    const q=sampleDownwash(f,f.x+x*f.radius,f.z+z*f.radius)
    assert.ok(q.ax*x+q.az*z>0&&q.windX*x+q.windZ*z>0&&q.lift>0)
    assert.ok(q.foam>=0&&q.foam<=1)
    total+=q.foam
    peak=Math.max(peak,q.airSpeed)
  }
  assert.ok(total>25&&peak>20)
  const h=sampleDownwash(f,f.x,f.z,.25)
  assert.ok(h.ax>0&&h.ax===h.az)
})

test('world-space rotor interpolation stays locked through a scroll, without new dispatches',()=>{
  const f=createInteractionField({moving:true,downwash:true,foamHistory:true,size:257,style:'storm',swellScale:0})
  const track:number[]=[]
  const calls:ComputeNode[][]=[]
  const renderer={hasInitialized:()=>true,compute(nodes:ComputeNode[]){
    calls.push(nodes)
    if(nodes[0].name==='Water momentum')track.push(f.downwash?.x??0)
  }} as unknown as WebGPURenderer
  f.follow(renderer,100,-50)
  f.setDownwash(hover)
  assert.equal(f.downwash,null)
  f.step(renderer,1/60)
  f.follow(renderer,104,-50)
  const pose={...hover,x:102}
  f.setDownwash(pose)
  pose.x=500
  f.step(renderer,1/30)
  f.setDownwash({...hover,x:500})
  f.step(renderer,1/30)
  f.setDownwash(null)
  f.step(renderer,1/60)
  assert.deepEqual(track,[100,101,102,500,500,0])
  assert.equal(f.downwash,null)
  assert.equal(calls.length,8)
  assert.ok(calls.every(p=>p.length===2))
  f.dispose()
  assert.throws(()=>f.setDownwash(hover),/disposed/)
})

test('reject invalid inputs and reject use on stationary fields without opt-in',()=>{
  const f=createInteractionField()
  assert.throws(()=>f.setDownwash(hover),/Enable downwash/)
  for(const patch of [{height:-.5},{radius:0},{x:NaN},{vx:Infinity},{intensity:3}]){
    assert.throws(()=>downwashFootprint({...hover,...patch},0),RangeError)
  }
  assert.throws(()=>downwashFootprint(hover,NaN),RangeError)
  assert.throws(()=>sampleDownwash(downwashFootprint(hover,0),0,0,-1),RangeError)
  f.dispose()
})
