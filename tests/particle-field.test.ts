import test from 'node:test'
import assert from 'node:assert/strict'
import type {ComputeNode,WebGPURenderer} from 'three/webgpu'
import {createParticleField} from '../src/particles/field'
import {makeTank, selfWeight, shape, stepSeconds} from '../src/particles/model'

function capture(){
  const batches:ComputeNode[][]=[]
  const renderer={hasInitialized:()=>true,compute(passes:ComputeNode[]){batches.push(passes)}} as unknown as WebGPURenderer
  return {renderer,batches}
}

test('particle counts are deterministic, initially disjoint from walls, and in padded grid cells',()=>{
  const a=makeTank(.11)
  assert.equal(a.count,28512)
  assert.deepEqual(a.initial,makeTank(.11).initial)
  for(const s of [.09,.11,.2,.33,.4]){
    const {initial:p,width:w,height:h,cells}=makeTank(s)
    const occupied=new Set<string>()
    for(let j=0;j<p.length;j+=4){
      const x=p[j],y=p[j+1],z=p[j+2]
      assert.ok(Math.min(3-Math.abs(x),2-Math.abs(y-2),2-Math.abs(z))>=s/2-1e-6)
      assert.equal(p[j+3],1)
      const id=[x,y,z].map(v=>Math.round(v/s*8)).join(',')
      assert.ok(!occupied.has(id))
      occupied.add(id)
      const cx=1+Math.floor((x+3)/(2*s)),cy=1+Math.floor(y/(2*s)),cz=1+Math.floor((z+2)/(2*s))
      const cell=cx+w*(cy+h*cz)
      assert.ok(cell-(w*h+w+1)>=0&&cell+(w*h+w+1)<cells)
    }
  }
})

test('compact kernel sums to unit rest density and its gradient matches finite differences',()=>{
  let sum=0
  for(let x=-2;x<=2;x++)for(let y=-2;y<=2;y++)for(let z=-2;z<=2;z++){
    sum+=selfWeight*shape(Math.hypot(x,y,z))
  }
  assert.ok(Math.abs(sum-1)<1e-12)
  for(const r of [.01,.5,1,1.4,1.95,2.5]){
    const eps=.00001
    const slope=(shape(r+eps)-shape(r-eps))/(2*eps)
    assert.ok(Math.abs(slope+5*r*Math.max(0,1-r/2)**3)<1e-8)
  }
})

test('fixed cadence rebuilds grid each iteration and preserves public positions',()=>{
  for(const iterations of [1,2,3,4,8]){
    const field=createParticleField({spacing:.4,iterations})
    const {renderer,batches}=capture()
    const buffer=field.positions
    field.step(renderer,.25*stepSeconds)
    assert.equal(batches.length,0)
    field.step(renderer,1.75*stepSeconds)
    assert.equal(field.time,2*stepSeconds)
    assert.equal(batches.length,2)
    assert.equal(batches[0],batches[1])
    assert.equal(batches[0].length,2+4*iterations)
    assert.equal(batches[0].filter(n=>n.name==='Empty tank grid').length,iterations)
    assert.equal(batches[0].filter(n=>n.name==='Index tank particles').length,iterations)
    assert.equal(batches[0].filter(n=>n.name==='Tank contact and velocity').length,1)
    assert.equal(field.positions,buffer)
    let retired=0
    const owned=new Set(batches[0])
    for(const node of owned)node.addEventListener('dispose',()=>retired++)
    buffer.addEventListener('dispose',()=>retired++)
    field.dispose();field.dispose()
    assert.equal(retired,owned.size+1)
    assert.throws(()=>field.step(renderer,0),/disposed/)
    assert.throws(()=>field.setImpactor(0,0,0),/disposed/)
    assert.throws(()=>field.releaseImpactor(),/disposed/)
    assert.throws(()=>field.impact(),/disposed/)
  }
})

test('drag and release respect sphere clearance and speed, independently of frame partitioning',()=>{
  const {renderer}=capture()
  for(const spacing of [.11,.4]){
    const a=createParticleField({spacing}),b=createParticleField({spacing})
    for(const field of [a,b])field.setImpactor(-20,-1,17)
    let before=a.impact()
    for(let i=0;i<240;i++){
      if(i===120){a.releaseImpactor();b.releaseImpactor()}
      a.step(renderer,stepSeconds)
      if(i%4===3){
        b.step(renderer,4*stepSeconds)
        assert.deepEqual(a.impact(),b.impact())
      }
      const p=a.impact()
      assert.ok(Math.hypot(p.x-before.x,p.y-before.y,p.z-before.z)<=5*stepSeconds+1e-10)
      assert.ok(Math.min(3-Math.abs(p.x),2-Math.abs(p.y-2),2-Math.abs(p.z))>=p.radius+spacing-1e-10)
      before=p
    }
    a.dispose();b.dispose()
  }
})

test('aeration is optional, bound to the field lifetime, and adds no extra dispatches',()=>{
  const {renderer,batches}=capture()
  const plain=createParticleField({spacing:.33})
  const foam=createParticleField({spacing:.33,aeration:true})
  assert.equal(plain.aeration,undefined)
  const history=foam.aeration!
  assert.equal(history.itemSize,1)
  assert.equal(history.count,foam.count)
  assert.ok(history.array instanceof Float32Array)
  assert.ok(history.array.every(v=>v===0))
  plain.step(renderer,stepSeconds)
  foam.step(renderer,stepSeconds)
  assert.deepEqual(batches[0].map(p=>p.name),batches[1].map(p=>p.name))
  let retired=0
  history.addEventListener('dispose',()=>retired++)
  plain.dispose();foam.dispose();foam.dispose()
  assert.equal(retired,1)
})

test('invalid inputs fail before dispatch, inactive impactor returns zero radius',()=>{
  for(const spacing of [NaN,.01,.41,Infinity])assert.throws(()=>createParticleField({spacing}),RangeError)
  for(const iterations of [0,1.3,9,NaN])assert.throws(()=>createParticleField({iterations}),RangeError)
  const {renderer,batches}=capture()
  const field=createParticleField({impactor:false})
  assert.equal(field.impact().radius,0)
  for(const dt of [NaN,Infinity,-.1,2])assert.throws(()=>field.step(renderer,dt),RangeError)
  assert.throws(()=>field.setImpactor(0,NaN,0),RangeError)
  assert.equal(batches.length,0)
  field.dispose()
})

test('an unavailable or foreign renderer cannot consume simulation time',()=>{
  const field=createParticleField()
  const {renderer,batches}=capture()
  const offline={hasInitialized:()=>false} as WebGPURenderer
  assert.throws(()=>field.step(offline,.1),/Initialize/)
  field.step(renderer,stepSeconds)
  assert.equal(batches.length,1)
  assert.throws(()=>field.step(capture().renderer,.1),/another renderer/)
  assert.equal(field.time,stepSeconds)
  field.dispose()
})
