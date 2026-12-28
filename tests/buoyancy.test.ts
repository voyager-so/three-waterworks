import test from 'node:test'
import assert from 'node:assert/strict'
import {
  accumulateBuoyancy, sphereBuoyancy, type BuoyancyVector, type BuoyancySample,
} from '../src/index.js'

const v=(x=0,y=0,z=0)=>({x,y,z})
const point=(center=v(),radius=1,velocity=v())=>({center,radius,velocity})
const dot=(a:BuoyancyVector,b:BuoyancyVector)=>a.x*b.x+a.y*b.y+a.z*b.z
function close(a:number,b:number,tolerance=1e-10){
  assert.ok(Math.abs(a-b)<=tolerance*Math.max(1,Math.abs(b)),a+' != '+b)
}

test('dry, half and full sphere displaced volumes, pressure lift and application point',()=>{
  const sphere=point(v(3,5,-1),2)
  const full=32*Math.PI/3
  for(const [height,fraction,y] of [[0,0,3],[3,0,3],[5,.5,4.25],[7,1,5],[20,1,5]]){
    const s=sphereBuoyancy(sphere,{height},{density:1025,gravity:9.8})
    close(s.volume,fraction*full)
    close(s.fraction,fraction)
    close(s.lift,1025*9.8*fraction*full)
    assert.deepEqual(s.point,v(3,y,-1))
    assert.deepEqual(s.force,v(0,s.lift,0))
  }
})

test('volume and first moment match numerical integration of thin horizontal slices',()=>{
  for(const radius of [.1,.6,2.4])for(const percent of [1e-7,.05,.19,.37,.75,.97,.99999]){
    const h=2*radius*percent
    const s=sphereBuoyancy(point(v(),radius),{height:h-radius})
    const stride=h/4096
    let volume=0,moment=0
    for(let i=0;i<4096;i++){
      const y=-radius+(i+.5)*stride
      const slice=Math.PI*(radius*radius-y*y)*stride
      volume+=slice
      moment+=y*slice
    }
    close(s.volume,volume,5e-8)
    close(s.point.y,moment/volume,1e-7)
    assert.ok(s.fraction>=0&&s.fraction<=1)
  }
})

test('still fluid, matching current, pure drag, and continuous quadratic law',()=>{
  const sphere=point(v(),1,v(3,0,4))
  const options={density:2,gravity:0,dragCoefficient:1}
  const s=sphereBuoyancy(sphere,{height:1},options)
  close(s.force.x,-15*Math.PI)
  close(s.force.z,-20*Math.PI)
  const carried=sphereBuoyancy(sphere,{height:1,velocity:v(3,0,4)},options)
  close(dot(carried.drag,carried.drag),0)
  const dry=sphereBuoyancy(sphere,{height:-2},options)
  close(dot(dry.force,dry.force),0)
  const noDrag=sphereBuoyancy(sphere,{height:2},{dragCoefficient:0})
  close(dot(noDrag.drag,noDrag.drag),0)
})

test('bounded quadratic drag dissipates relative energy without reversal over extreme timesteps',()=>{
  const flow=v(1,2,-3),velocity=v(3,9,-7),relative=v(2,7,-4)
  for(const dt of [1e-6,1/120,.05,1,50])for(const effectiveMass of [.002,1,250,1e6]){
    const s=sphereBuoyancy(point(v(),.7,velocity),{height:.17,velocity:flow},{dt,effectiveMass,gravity:0})
    const {x,y,z}=s.force
    const after=v(relative.x+x*dt/effectiveMass,relative.y+y*dt/effectiveMass,relative.z+z*dt/effectiveMass)
    assert.ok(dot(relative,s.drag)<0)
    assert.ok(dot(relative,after)>=0)
    assert.ok(dot(after,after)<dot(relative,relative))
    // The exact average for frozen area composes across two half steps.
    const a=sphereBuoyancy(point(v(),.7,velocity),{height:.17,velocity:flow},{dt:dt/2,effectiveMass,gravity:0})
    const mid=v(velocity.x+a.drag.x*dt/(2*effectiveMass),velocity.y+a.drag.y*dt/(2*effectiveMass),velocity.z+a.drag.z*dt/(2*effectiveMass))
    const b=sphereBuoyancy(point(v(),.7,mid),{height:.17,velocity:flow},{dt:dt/2,effectiveMass,gravity:0})
    close(after.x,mid.x-flow.x+b.drag.x*dt/(2*effectiveMass))
    close(after.y,mid.y-flow.y+b.drag.y*dt/(2*effectiveMass))
    close(after.z,mid.z-flow.z+b.drag.z*dt/(2*effectiveMass))
  }
})

test('rotating half sphere applies drag at the cap centroid, including the lower lever arm',()=>{
  const center=v(2,1,-4),omega=v(1,0,2)
  const sample=sphereBuoyancy({...point(center),angularVelocity:omega},{height:1},{gravity:0})
  assert.ok(sample.force.x<0&&sample.force.z>0)
  close(sample.force.x,-2*sample.force.z)
  const sum=accumulateBuoyancy({force:v(),torque:v()},sample,center)
  close(sum.torque.x,-.375*sample.force.z)
  close(sum.torque.z,.375*sample.force.x)
  assert.ok(dot(sum.torque,omega)<0)
})

test('accumulated lift restores a heeled pair and moments are translation invariant',()=>{
  for(const center of [v(),v(42,6,-15)]){
    const sum={force:v(),torque:v()}
    for(const side of [-1,1]){
      const sphere=point(v(center.x+side*2,center.y+.2*side,center.z+1))
      const sample=sphereBuoyancy(sphere,{height:center.y})
      assert.equal(accumulateBuoyancy(sum,sample,center),sum)
    }
    close(sum.force.y,4*Math.PI/3*9810)
    close(sum.torque.x,-sum.force.y)
    close(sum.torque.y,0)
    assert.ok(sum.torque.z<0)
  }
})

test('reusing output overwrites every component and invalid inputs leave it unchanged',()=>{
  const source=point(v(0,.8,3),2,v(1,2,3))
  const before=structuredClone(source)
  const out=sphereBuoyancy(source,{height:1})
  const refs=[out.point,out.drag,out.force]
  assert.equal(sphereBuoyancy(point(),{height:-4},{},out),out)
  assert.deepEqual(source,before)
  assert.deepEqual(out,sphereBuoyancy(point(),{height:-4}))
  for(const [i,key] of (['point','drag','force'] as const).entries())assert.equal(out[key],refs[i])
  const snapshot:BuoyancySample=structuredClone(out)
  for(const options of [{dt:.1},{effectiveMass:1},{dt:-1,effectiveMass:1},{dt:1,effectiveMass:0},
    {density:-1},{gravity:NaN},{dragCoefficient:-1},{dt:1,effectiveMass:Infinity}]){
    assert.throws(()=>sphereBuoyancy(source,{height:3},options,out),RangeError)
  }
  for(const invalid of [point(v(),0),point(v(NaN)),point(v(),1,v(0,0,Infinity)),
    {...point(),angularVelocity:v(NaN)}]){
    assert.throws(()=>sphereBuoyancy(invalid,{height:1},{},out),RangeError)
  }
  assert.throws(()=>sphereBuoyancy(point(),{height:NaN},{},out),RangeError)
  assert.throws(()=>sphereBuoyancy(point(),{height:1,velocity:v(0,NaN)},{},out),RangeError)
  assert.deepEqual(out,snapshot)
})
