import test from 'node:test'
import assert from 'node:assert/strict'
import type {WebGPURenderer,ComputeNode} from 'three/webgpu'
import {createParticleField,type TankBox,type FillBox} from '../src/particles/field'
import {makeContainer,makeTank} from '../src/particles/model'

const domain:TankBox={min:[-4,.5,-1.1],max:[4,3.5,1.1]}
const water:FillBox={min:domain.min,max:[4,1.7,1.1]}
const small:TankBox={min:[1,2,3],max:[2,3,4]}

test('default layout and translated marine fill preserve their lattice and total volume',()=>{
  const original=createParticleField()
  assert.deepEqual(original.positions.array,makeTank(.11).initial)
  assert.equal(original.count,28512)
  assert.equal(original.impact().radius,.62)
  original.dispose()
  const tank=createParticleField({domain,fill:[water],spacing:.1})
  assert.equal(tank.count,80*12*22)
  assert.equal(tank.impact().radius,0)
  assert.equal(tank.positions.count,tank.count)
  assert.ok(Math.abs(tank.count*tank.spacing**3-21.12)<1e-8)
  const data=tank.positions.array
  for(let i=0;i<tank.count;i++){
    const x=i%80,y=Math.floor(i/80)%12,z=Math.floor(i/960)
    assert.ok(Math.abs(data[4*i]-(-3.95+.1*x))<1e-6)
    assert.ok(Math.abs(data[4*i+1]-(.55+.1*y))<1e-6)
    assert.ok(Math.abs(data[4*i+2]-(-1.05+.1*z))<1e-6)
    assert.equal(data[4*i+3],1)
  }
  tank.dispose()
})

test('overlapping and touching boxes assign one velocity per site in list order',()=>{
  const first:FillBox={min:[1,2,3],max:[1.625,3,4],velocity:[1,2,3]}
  const second:FillBox={min:[1.375,2,3],max:[2,3,4],velocity:[-1,0,0]}
  const a=makeContainer(.25,small,[first,second,first],false)
  const b=makeContainer(.25,small,[second,first],false)
  assert.equal(a.count,64)
  assert.deepEqual(a.initial,b.initial)
  assert.equal(a.speed[4],1)
  assert.equal(b.speed[4],-1)
  assert.equal(a.speed[8],-1)
  assert.deepEqual(Array.from(a.speed.slice(0,4)),[1,2,3,0])
  assert.equal(makeContainer(.25,small,undefined,false).count,32)
  assert.equal(makeContainer(.25,{min:[0,0,0],max:[.25,.25,.25]},undefined,false).count,1)
})

test('seeding and gravity are immutable inputs, including a large translation',()=>{
  const translated:TankBox={min:[4097,-2046,1027],max:[4098,-2045,1028]}
  const v=makeContainer(.25,translated,undefined,false)
  assert.deepEqual(v.local,makeContainer(.25,small,undefined,false).local)
  const moving:FillBox={...translated,velocity:[2,0,0]}
  const tank=createParticleField({domain:translated,fill:[moving],spacing:.25,gravity:[0,0,0],aeration:true})
  const passes:ComputeNode[][]=[]
  const renderer={hasInitialized:()=>true,compute(nodes:ComputeNode[]){passes.push(nodes)}} as unknown as WebGPURenderer
  const binding=tank.positions
  for(const x of [0,3,0,-3]){
    tank.setGravity(x,-9,1)
    tank.step(renderer,1/120)
  }
  assert.equal(passes.length,4)
  assert.ok(passes.every(p=>p.length===14&&p===passes[0]))
  assert.equal(binding,tank.positions)
  assert.throws(()=>tank.setGravity(NaN,0,0),RangeError)
  let releases=0
  binding.addEventListener('dispose',()=>releases++)
  tank.dispose();tank.dispose()
  assert.equal(releases,1)
  assert.throws(()=>tank.setGravity(0,0,0),/disposed/)
})

test('optional world-space sphere is excluded at initialization and stays inside walls',()=>{
  const tank=createParticleField({domain,fill:[domain],impactor:true,spacing:.2})
  const p=tank.positions.array,b=tank.impact()
  assert.equal(b.radius,.62)
  for(let i=0;i<p.length;i+=4)assert.ok(Math.hypot(p[i]-b.x,p[i+1]-b.y,p[i+2]-b.z)>=.72-1e-6)
  tank.setImpactor(100,-200,150)
  tank.step({hasInitialized:()=>true,compute(){}} as unknown as WebGPURenderer,1)
  const end=tank.impact()
  assert.ok(Math.abs(end.x-3.18)<1e-7&&Math.abs(end.y-1.32)<1e-7&&Math.abs(end.z-.28)<1e-7)
  tank.dispose()
})

test('reject degenerate, oversized and unsafe layouts before GPU work',()=>{
  for(const box of [
    {min:[0,0,0],max:[0,1,1]},{min:[0,0,0],max:[1,.04,1]},
    {min:[0,0,0],max:[1,1,NaN]},{min:[0,0,0],max:[1e5,1e5,1e5]},
  ] as TankBox[])assert.throws(()=>createParticleField({domain:box}),RangeError)
  assert.throws(()=>createParticleField({domain:small,impactor:true}),/impactor/)
  assert.throws(()=>createParticleField({domain,fill:[]}),/boxes/)
  assert.throws(()=>createParticleField({domain,fill:Array(65).fill(water)}),/boxes/)
  assert.throws(()=>createParticleField({domain,fill:[small]}),/outside/)
  assert.throws(()=>createParticleField({domain,fill:[{...water,velocity:[20,0,0]}]}),/velocity/)
  assert.throws(()=>createParticleField({domain,gravity:[0,0,Infinity]}),/gravity/)
  const huge:TankBox={min:[0,0,0],max:[10,10,10]}
  assert.throws(()=>createParticleField({domain:huge,fill:[huge]}),/particle capacity/)
  assert.throws(()=>createParticleField({domain,fill:[{min:[1,1,0],max:[1.01,1.01,.01]}]}),/No particle/)
})

test('translating a sphere tangent to the wall or lattice preserves mass',()=>{
  for(const offset of [0,8,32,4096,65536]){
    const cube=(size:number):TankBox=>({
      min:[offset,offset,offset],max:[offset+size,offset+size,offset+size],
    })
    assert.equal(makeContainer(.1,cube(1.2),undefined,false).cells,8**3)
    const snug=makeContainer(.1,cube(1.44),undefined,true)
    assert.equal(snug.count,776)
    assert.ok(snug.half.every(h=>h>=.72))
    const d=cube(2.6)
    const full=makeContainer(.12,d,[d],true)
    assert.equal(full.count,8494)
    assert.throws(()=>makeContainer(.1,cube(1.439999),undefined,true),/impactor/)
  }
})

test('near-equal bounds from arithmetic select one lattice, invalid custom fills fail closed',()=>{
  const box:TankBox={min:[0,0,0],max:[.3,.3,.3]}
  const fill:FillBox={min:[0,0,0],max:[3*.1,.3,.3]}
  assert.equal(makeContainer(.1,box,[fill],false).count,27)
  assert.throws(()=>makeContainer(.1,box,[{...fill,max:[.300001,.3,.3]}],false),/outside/)
  assert.throws(()=>makeContainer(.1,box,null as unknown as FillBox[],false),/boxes/)
})
