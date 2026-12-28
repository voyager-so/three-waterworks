import test from 'node:test'
import assert from 'node:assert/strict'
import type {ComputeNode,WebGPURenderer} from 'three/webgpu'
import {createParticleField,type ParticleSolid,type TankBox} from '../src/particles/field'
import {makeContainer,makeTank} from '../src/particles/model'
import {solidDistance} from '../src/particles/solids'

const domain:TankBox={min:[-3,-2,-2],max:[3,2,2]}
const solids:ParticleSolid[]=[
  {type:'box',min:[-2,-2,-2],max:[-1.5,1,2]},
  {type:'sphere',center:[-.5,0,0],radius:.5},
  {type:'capsule',a:[1,-1,-1],b:[2,1,1],radius:.5},
]
const spacing=.25

test('box, sphere and oblique capsule distances respect corners, ends and interior points',()=>{
  const [block,ball,bar]=makeContainer(spacing,domain,undefined,false,solids).solids
  assert.equal(solidDistance(block,-1.75,0,0),-.25)
  assert.equal(solidDistance(block,-1.5,.5,0),0)
  assert.equal(solidDistance(block,-1.2,1.4,0),.5)
  assert.equal(solidDistance(ball,-.5,0,0),-.5)
  assert.equal(solidDistance(ball,.5,0,0),.5)
  assert.equal(solidDistance(bar,1.5,0,0),-.5)
  assert.equal(solidDistance(bar,1.5,1,-1),Math.SQRT2-.5)
  assert.equal(solidDistance(bar,3,3,3),2.5)
  assert.equal(solidDistance(bar,0,-3,-3),2.5)
})

test('fill excludes overlapping sites exactly once, keeps tangent centres and preserves order under translation',()=>{
  const src=makeContainer(spacing,domain,[domain],false)
  const clipped=makeContainer(spacing,domain,[domain,domain],false,solids)
  let count=0
  for(let i=0;i<src.count;i++){
    const [x,y,z]=src.local.subarray(4*i,4*i+3)
    const along=Math.max(0,Math.min(1,((x-1)+2*(y+1)+2*(z+1))/9))
    if((x>=-2&&x<=-1.5&&y<=1)||Math.hypot(x+.5,y,z)<.625||
        Math.hypot(x-1-along,y+1-2*along,z+1-2*along)<.625)continue
    assert.equal(clipped.local[4*count],x)
    assert.equal(clipped.local[4*count+1],y)
    assert.equal(clipped.local[4*count+2],z)
    count++
  }
  assert.equal(count,clipped.count)
  assert.ok(count<src.count)
  const moved:TankBox={min:[4093,-2,-2],max:[4099,2,2]}
  const translated=makeContainer(spacing,moved,[moved],false,[
    {type:'box',min:[4094,-2,-2],max:[4094.5,1,2]},
    {type:'sphere',center:[4095.5,0,0],radius:.5},
    {type:'capsule',a:[4097,-1,-1],b:[4098,1,1],radius:.5},
  ])
  assert.deepEqual(translated.local,clipped.local)
  assert.deepEqual(translated.solids,clipped.solids)
})

test('empty lists leave the default dam break intact and solids keep the same compute schedule',()=>{
  const dam=createParticleField({spacing,solids:[]})
  assert.deepEqual(dam.positions.array,makeTank(spacing).initial)
  assert.equal(dam.impact().radius,.62)
  dam.dispose()
  const field=createParticleField({spacing,domain,solids,aeration:true})
  assert.equal(field.impact().radius,0)
  const passes:ComputeNode[][]=[]
  const renderer={hasInitialized:()=>true,compute(batch:ComputeNode[]){passes.push(batch)}} as unknown as WebGPURenderer
  field.step(renderer,1/120)
  field.setGravity(4,-7,0)
  field.step(renderer,1/120)
  assert.equal(passes[0].length,14)
  assert.equal(passes[1],passes[0])
  field.dispose()
})

test('invalid geometry, moving impactor, narrow wall gaps and overlapping AABBs rejected',()=>{
  const reject=(shapes:ParticleSolid[])=>assert.throws(()=>createParticleField({spacing,domain,solids:shapes}),RangeError)
  reject(Array(9).fill(solids[0]))
  reject([{type:'sphere',center:[0,NaN,0],radius:.2}])
  reject([{type:'capsule',a:[0,0,0],b:[0,0,Infinity],radius:.2}])
  reject([{type:'capsule',a:[0,0,0],b:[0,1,0],radius:.1}])
  reject([{type:'box',min:[-2,0,0],max:[-1.9,1,1]}])
  reject([{type:'box',min:[-3.1,0,0],max:[-1,1,1]}])
  reject([{type:'box',min:[-2.9,0,0],max:[-1,1,1]}])
  reject([{type:'sphere',center:[2.5,0,0],radius:.5}])
  reject([solids[0],{type:'sphere',center:[-.75,0,0],radius:.5}])
  reject([{type:'box',...domain}])
  assert.throws(()=>createParticleField({spacing,domain,solids,impactor:true}),/impactor/)
})
