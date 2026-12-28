import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Scene } from 'three/webgpu'
import { createFloes, type Point } from '../demo/floes'

type Field=ReturnType<typeof createFloes>
const flat=()=>0
const ignore=()=>{}
function shapes(field:Field){
  const result:Point[][]=[]
  field.forEachOutline(poly=>result.push(poly.map(p=>({...p}))))
  return result
}
function area(poly:Point[]){
  let a=0
  for(let i=0;i<poly.length;i++){
    const p=poly[i],q=poly[(i+1)%poly.length]
    a+=p.x*q.z-p.z*q.x
  }
  return .5*a
}
const sum=(list:Point[][])=>list.reduce((s,p)=>s+area(p),0)

// Independent one-sided edge test. Positive when an opposing polygon
// reaches into the interior, negative if it lies entirely outside.
function reach(a:Point[],b:Point[]){
  let result=Infinity
  for(let i=0;i<a.length;i++){
    const p=a[i],q=a[(i+1)%a.length],dx=q.x-p.x,dz=q.z-p.z
    let inside=-Infinity
    for(const v of b)inside=Math.max(inside,(v.z-p.z)*dx-(v.x-p.x)*dz)
    if(inside<=0)return 0
    result=Math.min(result,inside/Math.hypot(dx,dz))
  }
  return result
}

test('floes tip and heave on a sloped surface, drift and turn without taps',()=>{
  const scene=new Scene(),field=createFloes(scene)
  try{
    const initial=shapes(field),hero=scene.children[0]
    const pos=hero.position.clone()
    assert.ok(initial.length>=40 && initial.length<60)
    assert.ok(field.cameraFloor(pos.x,pos.z)>.9)
    const elevation=(x:number,z:number)=>.17+.03*x-.01*z
    let events=0
    for(let i=0;i<200;i++)field.step(.05,elevation,()=>events++)
    assert.ok(hero.position.distanceTo(pos)>.15)
    assert.ok(Math.abs(hero.position.y-elevation(hero.position.x,hero.position.z))<.01)
    assert.ok(Math.hypot(hero.rotation.x,hero.rotation.z)>.02)
    assert.ok(scene.children.some(o=>Math.abs(o.rotation.y)>.08))
    assert.ok(events>0 && events<100)
    assert.equal(shapes(field).length,initial.length)
  }finally{field.dispose()}
})

test('a growing crack separates two conserved shards at the same fixed tick across frame cadences',()=>{
  function run(rate:number){
    const scene=new Scene(),field=createFloes(scene)
    try{
      const before=shapes(field)
      const hero=scene.children[0] as Mesh
      const original=hero.geometry.attributes.grainFrame
      const summit=Array.from({length:original.count},(_,i)=>i).reduce((a,i)=>original.getY(i)>original.getY(a)?i:a)
      field.impact(-1,.7,.18)
      assert.equal(hero.children.length,0)
      field.impact(-1,.7,1.3)
      const crack=hero.getObjectByName('Propagating fracture')
      assert.ok(crack instanceof Mesh)
      assert.equal(crack.geometry.drawRange.count,0)
      const events:number[][]=[]
      for(let i=1;i<=2*rate;i++){
        field.step(1/rate,flat,(...event)=>events.push(event))
        if(i===rate/2){
          assert.ok(crack.geometry.drawRange.count>0)
          assert.equal(shapes(field).length,before.length)
        }
      }
      assert.ok(events.some(e=>e[2]>.6))
      const after=shapes(field)
      assert.equal(hero.parent,null)
      // The highest point of the old ridge remains attached to its shard.
      const intact=scene.children.slice(-2).some(child=>{
        const frame=(child as Mesh).geometry.attributes.grainFrame
        for(let i=0;i<frame.count;i++){
          if(Math.hypot(frame.getX(i)-original.getX(summit),frame.getY(i)-original.getY(summit),
            frame.getZ(i)-original.getZ(summit))<1e-5)return true
        }
        return false
      })
      assert.ok(intact)

      assert.equal(after.length,before.length+1)
      assert.ok(Math.abs(sum(before)-sum(after))<1e-7)
      return {after,events}
    }finally{field.dispose()}
  }
  assert.deepEqual(run(30),run(120))
})

test('repeated impacts and simultaneous fractures stay bounded and leave no persistent interpenetration',()=>{
  const scene=new Scene(),field=createFloes(scene)
  try{
    const before=sum(shapes(field))
    for(let i=0;i<19;i++){
      const p=scene.children[i].position
      field.impact(p.x,p.z,1.5)
    }
    let peak=0
    for(let frame=0;frame<320;frame++){
      if(frame%13===0){
        const p=scene.children[frame%scene.children.length].position
        field.impact(p.x+.1,p.z-.3,1.9)
      }
      field.step(.05,flat,(x,z,s)=>{
        assert.ok(Math.max(Math.abs(x),Math.abs(z))<29 && s>0 && s<=2)
      })
      if(frame%10!==0)continue
      const all=shapes(field)
      assert.ok(all.length<=60)
      assert.ok(Math.abs(sum(all)-before)<1e-6)
      for(let i=0;i<all.length;i++){
        const a=all[i]
        assert.ok(area(a)>.05 && a.length>=3)
        for(const p of a)assert.ok(Math.max(Math.abs(p.x),Math.abs(p.z))<=29)
        for(let j=0;j<i;j++)peak=Math.max(peak,Math.min(reach(a,all[j]),reach(all[j],a)))
      }
    }
    assert.equal(shapes(field).length,60)
    assert.ok(peak<.05,'excess overlap '+peak+' m')
  }finally{field.dispose()}
})

test('shared material and all geometry, including a live fracture, release exactly once',()=>{
  const scene=new Scene(),field=createFloes(scene)
  field.impact(-1,.7,1.4)
  const owned=new Set()
  let releases=0
  scene.traverse(o=>{
    if(!(o instanceof Mesh))return
    const {attributes}=o.geometry
    assert.ok(attributes.position.count>0)
    assert.equal(attributes.grainFrame.count,attributes.position.count)
    assert.equal(attributes.ridgeFrame.count,attributes.position.count)
    assert.ok(attributes.ridgeFrame.array.every(Number.isFinite))
    assert.ok(attributes.position.array.every(Number.isFinite))
    for(const item of [o.material,o.geometry]){
      if(owned.has(item))continue
      owned.add(item)
      item.addEventListener('dispose',()=>releases++)
    }
  })
  assert.throws(()=>field.step(-1,flat,ignore),RangeError)
  assert.throws(()=>field.impact(0,NaN,1),RangeError)
  field.dispose();field.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(releases,owned.size)
  assert.throws(()=>field.impact(0,0,1),/disposed/)
  assert.throws(()=>field.step(.01,flat,ignore),/disposed/)
})
