import test from 'node:test'
import assert from 'node:assert/strict'
import {type ComputeNode,type WebGPURenderer} from 'three/webgpu'
import {createParticleField} from '../src/particles/field'
import {createImpactorBody} from '../src/particles/impactor-body'
import {stepSeconds as h} from '../src/particles/model'

function delayed(){
  let publish:(buf:ArrayBuffer)=>void=()=>{throw Error('No read requested')}
  let reads=0
  const batches:ComputeNode[][]=[]
  const renderer={
    hasInitialized:()=>true,
    compute(passes:ComputeNode[]){batches.push(passes)},
    getArrayBufferAsync(){
      reads++
      return new Promise<ArrayBuffer>(resolve=>{publish=resolve})
    },
  } as unknown as WebGPURenderer
  return {renderer,batches,get reads(){return reads},
    reply:(x:number,ticks:number)=>publish(new Float32Array([x,-2*x,0,ticks*h]).buffer)}
}

test('reaction is optional and does not change the normal solve schedule',async()=>{
  for(const fluidDensity of [0,-1,NaN,Infinity,10001])
    assert.throws(()=>createParticleField({fluidDensity}),RangeError)
  assert.throws(()=>createParticleField({impactor:false,reaction:true}),/impactor/)
  const f=createParticleField({spacing:.33})
  const {renderer,batches}=delayed()
  try{
    f.step(renderer,h)
    assert.equal(f.reaction,undefined)
    assert.equal(await f.readReaction(renderer),null)
    assert.equal(f.flushReaction(renderer),false)
    assert.equal(batches.length,1)
    assert.throws(()=>createImpactorBody(f),/fresh/)
  }finally{f.dispose()}
})

test('reaction drains disjoint intervals and defers the last buffer disposal while mapping',async()=>{
  const f=createParticleField({spacing:.33,reaction:true,aeration:true})
  const io=delayed(),r=io.renderer
  assert.equal(await f.readReaction(r),null)
  f.step(r,2*h)
  assert.deepEqual(io.batches.map(b=>b.length),[14,14])
  await assert.rejects(f.readReaction(delayed().renderer),/another renderer/)
  const first=f.readReaction(r)
  f.step(r,3*h)
  assert.equal(await f.readReaction(r),null)
  assert.equal(f.flushReaction(r),false)
  assert.equal(io.reads,1)
  io.reply(4,2)
  assert.deepEqual(await first,{time:2*h,duration:2*h,impulse:[4,-8,0],force:[240,-480,0]})
  assert.equal(f.flushReaction(r),true)
  assert.equal(f.flushReaction(r),false)
  assert.equal(await f.readReaction(r),null)
  assert.equal(io.reads,1)
  f.step(r,h)
  const next=f.readReaction(r)
  let buffers=0,passes=0
  f.reaction!.addEventListener('dispose',()=>buffers++)
  const nodes=new Set(io.batches.flat())
  for(const n of nodes)n.addEventListener('dispose',()=>passes++)
  f.dispose();f.dispose()
  assert.equal(buffers,0)
  assert.equal(passes,nodes.size)
  io.reply(1,1)
  assert.equal((await next)?.time,6*h)
  assert.equal(buffers,1)
  await assert.rejects(f.readReaction(r),/disposed/)
  assert.throws(()=>f.flushReaction(r),/disposed/)
})

test('delayed body applies integrated momentum once and drops expired packets',async()=>{
  const f=createParticleField({spacing:.22,reaction:true})
  const io=delayed(),r=io.renderer
  const body=createImpactorBody(f,{mass:100,damping:0,gravity:[0,0,0],maxAge:5*h})
  try{
    body.step(r,2*h)
    body.step(r,h)
    assert.equal(io.reads,1)
    assert.deepEqual(body.velocity,[0,0,0])
    io.reply(10,2)
    await body.pending
    body.step(r,2*h)
    assert.equal(body.accepted,1)
    assert.ok(Math.abs(body.velocity[0]-.1)+Math.abs(body.velocity[1]+.2)<1e-10)
    body.step(r,5*h)
    io.reply(80,3)
    await body.pending
    body.step(r,h)
    assert.equal(body.expired,1)
    assert.ok(Math.abs(body.velocity[0]-.1)+Math.abs(body.velocity[1]+.2)<1e-10)
    io.reply(0,6)
    await body.pending
    body.step(r,h)
    assert.equal(body.expired,2)
    io.reply(0,1)
    await body.pending
    body.dispose()
    assert.throws(()=>body.step(r,h),/disposed/)
  }finally{body.dispose();f.dispose()}
})

test('bounded drop respects tank walls and rejects competing owners and malformed readback',async()=>{
  const f=createParticleField({spacing:.22,reaction:true})
  const io=delayed()
  for(const mass of [0,NaN,-1,Infinity])assert.throws(()=>createImpactorBody(f,{mass}),RangeError)
  const body=createImpactorBody(f,{restitution:0})
  try{
    body.applyImpulse(0,-1e6,0)
    assert.deepEqual(body.velocity,[0,-5,0])
    body.step(io.renderer,.8)
    assert.equal(body.velocity[1],0)
    assert.ok(Math.abs(f.impact().y-.84)<1e-8)
    io.reply(NaN,96)
    await body.pending
    assert.match(String(body.error),/Invalid/)
    assert.throws(()=>body.step(io.renderer,h),/Invalid/)
  }finally{body.dispose();f.dispose()}
  const b=createParticleField({spacing:.22,reaction:true})
  const other=createImpactorBody(b)
  b.step(io.renderer,h)
  assert.throws(()=>other.step(io.renderer,h),/own/)
  other.dispose();b.dispose()
})
