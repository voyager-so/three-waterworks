import test from 'node:test'
import assert from 'node:assert/strict'
import {Scene,type WebGPURenderer,type StorageBufferAttribute} from 'three/webgpu'
import {createOcean,createInteractionQueries,createInteractionField,addInteraction,sampleWavesAt} from '../src/index.js'

function near(a:number,b:number){
  assert.ok(Math.abs(a-b)<1e-6,a+' != '+b)
}

test('finite patch slopes include signed X, Z, ties and overlapping shoreline',()=>{
  const ocean=createOcean(new Scene(),{style:'storm',shoreline:{start:45,end:80},swellScale:1.5})
  try{
    for(const [x,z] of [[42,2],[-51,53],[58,55],[66,66],[40,-70],[-60,-60],[-88,0],[100,0]]){
      const {height,normal:n}=ocean.sample(x,z)
      const h=ocean.elevation,d=1e-5
      near(height,h(x,z))
      near(-n.x/n.y,(h(x+d,z)-h(x-d,z))/(2*d))
      near(-n.z/n.y,(h(x,z+d)-h(x,z-d))/(2*d))
    }
    const flat=ocean.sample(100,0)
    near(flat.height,0)
    near(flat.normal.y,1)
    near(Math.hypot(flat.velocity.x,flat.velocity.y,flat.velocity.z),0)
    near(ocean.elevation(62,0),.75*sampleWavesAt(62,0,0,'storm').height)
  }finally{ocean.dispose()}
})

test('local readback snapshots inputs, rejects overlap, defers disposal and borrows solver',async()=>{
  const pool=createInteractionField({size:65})
  const q=createInteractionQueries(pool,{capacity:1})
  let done!:(result:ArrayBuffer)=>void,released=0,borrowed=0
  pool.field.addEventListener('dispose',()=>borrowed++)
  const renderer={hasInitialized:()=>true,compute(){},
    getArrayBufferAsync(out:StorageBufferAttribute,_target:null,offset:number,bytes:number){
      assert.equal(offset,0)
      assert.equal(bytes,32)
      out.addEventListener('dispose',()=>released++)
      return new Promise<ArrayBuffer>(resolve=>done=resolve)
    }} as unknown as WebGPURenderer
  const points=[{x:30,z:1}]
  assert.throws(()=>createInteractionQueries(pool,{capacity:0}),RangeError)
  await assert.rejects(q.sample(renderer,[{x:NaN,z:0}]),RangeError)
  await assert.rejects(q.sample(renderer,[...points,...points]),RangeError)
  const read=q.sample(renderer,points)
  points[0].x=0
  points.length=0
  await assert.rejects(q.sample(renderer,[]),/pending/)
  q.dispose()
  q.dispose()
  assert.equal(released,0)
  done(new Float32Array([.5,.25,0,0,3,-1,2,.8]).buffer)
  const [sample]=await read
  near(sample.height,.25)
  near(sample.foam,.4)
  near(-sample.normal.x/sample.normal.y,.125-.375*.5)
  const base=sampleWavesAt(30,1,2,'reef')
  const total=addInteraction(base,sample)
  near(total.height,base.height+.25)
  near(total.normal.x/total.normal.y,base.normal.x/base.normal.y+.0625)
  near(total.velocity.x,base.velocity.x+1.5)
  near(total.velocity.y,base.velocity.y-.5)
  near(total.velocity.z,base.velocity.z+1)
  assert.equal(q.pending,false)
  assert.deepEqual([released,borrowed],[1,0])
  await assert.rejects(q.sample(renderer,[]),/disposed/)
  pool.dispose()
})

test('moving wake uses focus at submission and handles invalid reads',async()=>{
  const pool=createInteractionField({moving:true,size:65,style:'reef',swellScale:0})
  const q=createInteractionQueries(pool)
  const points=[{x:41+25.5,z:2}]
  let tries=0
  const renderer={hasInitialized:()=>true,compute(){},async getArrayBufferAsync(){
    return new Float32Array([++tries===1?NaN:1,0,0,0,1,2,3,0]).buffer
  }} as unknown as WebGPURenderer
  try{
    pool.follow(renderer,41,2)
    await assert.rejects(q.sample(renderer,points),/Invalid/)
    await assert.rejects(q.sample({...renderer} as WebGPURenderer,points),/same initialized/)
    const read=q.sample(renderer,points)
    pool.follow(renderer,-30,50)
    const [local]=await read
    near(local.height,.5)
    near(local.normal.x/local.normal.y,.3)
  }finally{q.dispose();pool.dispose()}
})
