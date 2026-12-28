import test from 'node:test'
import assert from 'node:assert/strict'
import {type WebGPURenderer} from 'three/webgpu'
import {captureOptions} from '../scripts/capture-options'
import {createBounce} from '../demo/bounce'
import {stepCapture} from '../demo/step-capture'

test('the tank accepts a reproducible drop and preserves the spherical baseline',()=>{
  for(const bounce of ['0','1']){
    const preset='scene=tank&bounce='+bounce+'&flow=1.25&anisotropy=0'
    assert.equal(captureOptions(['shot',preset]).preset,preset)
  }
  for(const bad of ['scene=flume&bounce=1','scene=tank&bounce=2','scene=tank&bounce=1&bounce=0'])
    assert.throws(()=>captureOptions(['shot',bad]))
})

test('aimed impulses and power change the trajectory independently of orbit controls',()=>{
  const a=createBounce(.4),b=createBounce(.4)
  try{
    assert.deepEqual(a.sphere(),b.sphere())
    a.launch(.25,0,-1)
    b.launch(.75,0,1)
    const u=a.body.velocity,v=b.body.velocity
    assert.ok(u[2]<0&&v[2]>0&&v[1]>u[1]&&v[0]<u[0])
    assert.match(a.readings(.25),/610 kg.*Launch ×0.25/)
    for(let i=0;i<50;i++)a.launch(1.5)
    assert.ok(Math.hypot(...a.body.velocity)<=5.00001)
  }finally{
    for(const game of [a,b]){game.body.dispose();game.field.dispose()}
  }
})

test('manual captures wait for feedback on every fixed tick and render only once',async()=>{
  const trace:string[]=[]
  await stepCapture(5,()=>trace.push('step'),()=>trace.push('draw'),
    async()=>{trace.push('fence')},async()=>{await Promise.resolve();trace.push('feedback')})
  assert.deepEqual(trace,[...Array(4).fill(['step','feedback']).flat(),'fence','step','feedback','draw','fence'])
})

// Isolate controller latency from the PBF solver with the same analytic
// restoring load at every cadence. This checks the integrator, not fluid accuracy.
async function oscillator(hz:number,drop:boolean){
  const {field,body,sphere,sync}=createBounce(.4)
  let last=0,peak=0,submissions=0,requests=0
  const renderer={
    hasInitialized:()=>true,
    compute(){submissions++},
    getArrayBufferAsync(){
      const dt=field.time-last
      last=field.time
      requests++
      const y=sphere().y,[x,v,z]=body.velocity
      const m=610*dt
      return Promise.resolve(new Float32Array([-m*x,m*(9.81+16*(1.65-y)-5*v),-m*z,dt]).buffer)
    },
  } as unknown as WebGPURenderer
  try{
    for(let i=0;i<4*hz;i++){
      body.step(renderer,1/hz)
      if(!drop||i<hz||i>=1.36*hz)await sync()
      peak=Math.max(peak,Math.hypot(...body.velocity))
      assert.ok(sphere().y>=1.02-1e-8&&sphere().y<=2.98+1e-8)
    }
    assert.equal(submissions,480+requests)
    assert.equal(field.time,4)
    assert.equal(body.expired>0,drop)
    assert.ok(Math.abs(sphere().y-1.65)<.01)
    assert.ok(peak<=5.00001)
    return sphere()
  }finally{body.dispose();field.dispose()}
}

test('body settles across frame rates and recovers from dropped feedback',async()=>{
  for(const hz of [15,30,60,120]){
    const stable=await oscillator(hz,false)
    assert.deepEqual(await oscillator(hz,false),stable)
    await oscillator(hz,true)
  }
})

test('short packets can overlap a longer release without reusing momentum',async()=>{
  const {createParticleField}=await import('../src/particles/field')
  const {createImpactorBody}=await import('../src/particles/impactor-body')
  const field=createParticleField({spacing:.22,reaction:true})
  const body=createImpactorBody(field,{mass:100,damping:0,gravity:[0,0,0],distribute:true})
  const h=1/120
  const commands=[[8,8],[4,1],[0,7],[0,3]]
  const renderer={
    hasInitialized:()=>true,compute(){},
    getArrayBufferAsync(){
      const [impulse,ticks]=commands.shift()!
      return Promise.resolve(new Float32Array([impulse,0,0,ticks*h]).buffer)
    },
  } as unknown as WebGPURenderer
  try{
    for(const [ticks,speed] of [[8,0],[1,.01],[7,.12],[3,.12]]){
      body.step(renderer,ticks*h)
      await body.pending
      assert.ok(Math.abs(body.velocity[0]-speed)<1e-8)
    }
    assert.equal(body.accepted,3)
    assert.equal(body.expired,0)
    assert.equal(body.error,undefined)
  }finally{body.dispose();field.dispose()}
})
