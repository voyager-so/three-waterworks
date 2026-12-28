import { makeTestRenderer } from './frame-fixtures'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Matrix4,Scene,Vector2} from 'three/webgpu'
import {createOcean,createInteractionField} from '../src/index.js'
import {HullPressure} from '../src/ocean/hull-pressure.js'
import {sloopLines} from '../demo/sloop-hull'

function near(a:number,b:number,eps=1e-9){assert.ok(Math.abs(a-b)<eps,a+' != '+b)}
const pose=new Matrix4()
const sections=(source:HullPressure)=>source.uniforms.slice(1).map(o=>o.value.clone())

test('sloop fits submerged sectional displacement, heels, pitches, clears the surface',()=>{
  const src=new HullPressure(sloopLines,1/6)
  assert.equal(src.contact.length(),0)
  src.set(pose)
  src.sample(0)
  const flat=sections(src)
  let displacement=0
  for(let i=0;i<flat.length;i++){
    const s=flat[i]
    const z=sloopLines[i][0].z
    const length=Math.max(.35,.975*((sloopLines[i+1]?.[0].z??z)-(sloopLines[i-1]?.[0].z??z)))
    displacement+=Math.PI*length*s.w/(3*s.z*.56)
    near(s.x,0)
    near(s.y,z)
  }
  near(displacement,1.87221,.04)
  src.set(new Matrix4().makeRotationZ(.42))
  src.sample(0)
  const heeled=sections(src)
  assert.ok(heeled[4].x<-.1)
  src.set(new Matrix4().makeRotationZ(-.42))
  src.sample(0)
  near(heeled[4].x,-sections(src)[4].x)
  src.set(new Matrix4().makeRotationX(.14))
  src.sample(0)
  const pitched=sections(src)
  assert.ok(pitched[8].w>flat[8].w&&pitched[2].w<flat[2].w)
  src.set(new Matrix4().makeTranslation(0,.5,0))
  src.sample(0)
  assert.ok(sections(src).every(o=>o.w===0))
})

test('pressure pose and stamps interpolate in world space and rebase at dispatch',()=>{
  const src=new HullPressure(sloopLines,.25)
  const m=new Matrix4().makeRotationY(Math.PI/2).setPosition(11,0,-3)
  src.set(m)
  src.finish()
  src.set(m.setPosition(13,0,-3))
  src.sample(.5,new Vector2(10,-2))
  const [p]=src.uniforms
  near(p.value.x,2)
  near(p.value.y,-1)
  near(p.value.z,1)
  near(p.value.w,0)
  const section=sections(src)[3]
  near(section.x,2+sloopLines[3][0].z)
  near(section.y,-1)
  src.set(null)
  src.sample(.8)
  assert.equal(p.value.length(),0)
  src.set(pose)
  src.sample(.8)
  near(p.value.x,0)
  near(p.value.w,1)
})

test('stationary contact uses heading through lateral slip, preserves the other motor slot',()=>{
  const ocean=createOcean(new Scene(),{pressureHull:sloopLines,hullCapacity:2,size:65})
  let calls=0
  const renderer=makeTestRenderer(()=>{calls++})
  try{
    ocean.simulation.setPressureHull(new Matrix4().makeTranslation(2,0,-1))
    const boats=[{x:2,z:-1,vx:4,vz:0},{x:4,z:3,vx:1,vz:-2}]
    ocean.step(renderer,1/60,{boat:boats})
    assert.equal(calls,1)
    assert.deepEqual(ocean.hulls[0].value.toArray(),[2,-1,0,1])
    assert.deepEqual(ocean.hulls[1].value.toArray(),[4,3,1,-2])
    ocean.simulation.setPressureHull(null)
    ocean.step(renderer,1/60,{boat:boats})
    assert.equal(ocean.hulls[0].value.length(),0)
  }finally{ocean.dispose()}
})

test('reject invalid profiles and preserve the last complete hull after a failed sample',()=>{
  const plain=createInteractionField({size:33})
  assert.throws(()=>plain.setPressureHull(pose),/pressureHull/)
  plain.dispose()
  for(const lines of [[],sloopLines.slice().reverse(),sloopLines.concat(sloopLines)])
    assert.throws(()=>new HullPressure(lines,.25),RangeError)
  const src=new HullPressure(sloopLines,.25)
  src.set(pose)
  src.sample(0)
  const initial=sections(src)
  assert.throws(()=>src.set(new Matrix4().makeScale(2,1,1)),RangeError)
  assert.throws(()=>src.set(new Matrix4().makeTranslation(1,0,0),(_,z)=>z>1?NaN:0),RangeError)
  src.sample(0)
  assert.deepEqual(sections(src),initial)
})
