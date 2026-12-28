import {Scene} from 'three/webgpu'
import {createOcean,sampleWavesAt} from '../src'
import {testRenderer} from './frame-fixtures'
import assert from 'node:assert/strict'
import test from 'node:test'
import type {ComputeNode,WebGPURenderer} from 'three/webgpu'
import {createInteractionField} from '../src/interaction'

function capture(){
  const calls:ComputeNode[][]=[]
  const renderer={hasInitialized:()=>true,compute(passes:ComputeNode[]){calls.push(passes)}} as unknown as WebGPURenderer
  return {renderer,calls}
}

test('wake windows track the requested centre continuously while snapping the lattice in chunks',()=>{
  for(const size of [32,48,49,128,257,1024]){
    const {renderer,calls}=capture()
    const f=createInteractionField({moving:true,size,style:'storm',swellScale:0})
    const dx=64/(size-1)
    const origin=f.origin.value
    assert.equal(f.moving,true)
    assert.equal(f.follow(renderer,2.999,-2.999),false)
    assert.deepEqual(f.focus!.value.toArray(),[2.999,-2.999])
    assert.equal(calls.length,0)
    assert.equal(f.follow(renderer,3,-3),true)
    const centre=origin.clone()
    assert.equal(f.follow(renderer,2.999,-2.999),false)
    assert.deepEqual(origin,centre)
    const command=calls[0]
    assert.deepEqual(command.map(p=>p.name),['Gather wake overlap','Publish wake window'])
    assert.deepEqual(command.map(p=>p.count),[size**2,size**2])
    for(let i=0;i<500;i++){
      const x=Math.sin(i*.13)*3000,z=i*1.24
      f.follow(renderer,x,z)
      assert.ok(Math.max(Math.abs(x-origin.x),Math.abs(z-origin.y))<=3)
      for(const v of [origin.x,origin.y])assert.ok(Math.abs(v/dx-Math.round(v/dx))<1e-9)
    }
    assert.ok(calls.every(batch=>batch===command))
    f.dispose()
  }
})

test('stationary features and moving patches reject incompatible operations before changing state',()=>{
  const {renderer,calls}=capture()
  const stationary=createInteractionField({size:65})
  assert.equal(stationary.moving,false)
  assert.equal(stationary.focus,undefined)
  assert.throws(()=>stationary.follow(renderer,5,2),/moving/)
  stationary.setInflow(0,1,1,0)
  stationary.setRocks([{x:0,z:0,radius:1}])
  stationary.step(renderer,1/60)
  assert.deepEqual(calls[0].map(p=>p.name),['Water momentum','Water continuity'])
  stationary.dispose()
  const f=createInteractionField({moving:true,size:65,style:'storm',swellScale:0})
  assert.throws(()=>f.setInflow(0,1,1,1),/inflow/)
  assert.throws(()=>f.setRocks([{x:0,z:0,radius:1}]),/rocks/)
  assert.throws(()=>f.setRocks([],{waterline:new Float32Array(65**2)}),/waterline/)
  for(const x of [NaN,Infinity,1e20])assert.throws(()=>f.follow(renderer,x,4),RangeError)
  assert.throws(()=>f.follow({hasInitialized:()=>false} as WebGPURenderer,7,0),/Initialize/)
  assert.equal(f.follow(renderer,4,0),true)
  const other=capture().renderer
  assert.throws(()=>f.follow(other,8,0),/another renderer/)
  assert.throws(()=>f.step(other,1/60),/another renderer/)
  assert.deepEqual(f.origin.value.toArray(),[4,0])
  assert.equal(calls.length,2)
  f.dispose()
})

test('recenterings between partial intervals preserve elapsed time and stable GPU handles',()=>{
  const {renderer,calls}=capture()
  const f=createInteractionField({moving:true,foamHistory:true,size:257,style:'storm',swellScale:0})
  const field=f.field,history=f.foamHistory!
  f.step(renderer,1/120)
  assert.equal(calls.length,0)
  f.follow(renderer,100,-100)
  f.step(renderer,1/120)
  assert.equal(calls.length,2)
  assert.equal(f.field,field)
  assert.equal(f.foamHistory,history)
  let disposed=0
  for(const resource of [...calls.flat(),field,history])resource.addEventListener('dispose',()=>disposed++)
  f.dispose()
  f.dispose()
  assert.equal(disposed,6)
  assert.throws(()=>f.follow(renderer,0,0),/disposed/)
})

test('a rejected scroll leaves the exposed origin and focus intact',()=>{
  const f=createInteractionField({moving:true,size:257,style:'storm',swellScale:0})
  let fail=true
  const renderer={hasInitialized:()=>true,compute(){
    if(fail)throw Error('failure')
  }} as unknown as WebGPURenderer
  assert.throws(()=>f.follow(renderer,4,6),/failure/)
  assert.deepEqual(f.origin.value.toArray(),[0,0])
  assert.deepEqual(f.focus!.value.toArray(),[0,0])
  fail=false
  assert.equal(f.follow(renderer,4,6),true)
  assert.deepEqual(f.origin.value.toArray(),[4,6])
  f.dispose()
})

test('moving ocean keeps world-space swell, hull shadows and spray at the target',()=>{
  const ocean=createOcean(new Scene(),{moving:true,foamHistory:true})
  const x=121,z=-167
  try{
    ocean.simulation.follow(testRenderer,x,z)
    ocean.step(testRenderer,1/60,{boat:{x,z,vx:12,vz:0}})
    assert.deepEqual(ocean.sample(x,z),sampleWavesAt(x,z,ocean.time,'reef'))
    assert.deepEqual(ocean.hulls[0].value.toArray(),[x,z,12,0])
    assert.equal(Math.abs(ocean.elevation(0,0)),0)
    const spray=ocean.spray.geometry
    const n=spray.instanceCount
    ocean.splash(0,0)
    assert.equal(spray.instanceCount,n)
    ocean.splash(x,z)
    assert.equal(spray.instanceCount,n+640)
    const p=spray.attributes.birth
    assert.ok(Math.hypot(p.getX(n)-x,p.getZ(n)-z)<.19)
    assert.ok(Math.abs(p.getY(n)-ocean.elevation(x,z))<1e-6)
  }finally{ocean.dispose()}
})

test('moving ocean is opt-in and rejects static field data',()=>{
  const scene=new Scene()
  for(const options of [{rocks:[{x:1,z:0,radius:1}]},{waterline:new Float32Array(1)},
    {shoreline:{start:0,end:2}},{plankton:true}]){
    assert.throws(()=>createOcean(scene,{moving:true,...options}),/Moving oceans/)
    assert.equal(scene.children.length,0)
  }
  const ocean=createOcean(scene)
  assert.throws(()=>ocean.simulation.follow(testRenderer,10,10),/Enable moving/)
  assert.equal(Math.abs(ocean.elevation(121,-167)),0)
  ocean.dispose()
})
