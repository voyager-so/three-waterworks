import { testRenderer as renderer } from './frame-fixtures'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {PerspectiveCamera,Vector3} from 'three/webgpu'
import {coast} from '../demo/assets-coast'
import {createInteractionField} from '../src/interaction'
import {sampleWavesAt} from '../src/waves'
import {createSlams,type Slam} from '../src/rock-contact'

const {rocks,geometry}=coast('storm')
geometry.dispose()
const field=createInteractionField({size:257,style:'storm',swellScale:1})
field.setRocks(rocks)

test('impact samples follow rising, incident wave faces and thin nearby maxima',()=>{
  const sample=createSlams(field.distance,{style:'storm'}).sample
  const previous:Slam[]=[]
  for(let i=0;i<=120;i++){
    const t=i/24,events=sample(t)
    assert.ok(events.length<=24)
    for(const event of events){
      const {x,z,nx,nz,y,birth,strength,seed}=event
      assert.ok(birth<=t && t<birth+1.85)
      assert.ok(strength>=0 && strength<=1 && seed>=0 && seed<1)
      if(previous.includes(event))continue
      const {height,velocity:v}=sampleWavesAt(x,z,birth,'storm')
      assert.equal(y,height)
      assert.ok(v.y>0 && v.x*nx+v.z*nz<0)
      for(const p of previous){
        if(birth-p.birth<20/24-1e-9)assert.ok(Math.hypot(x-p.x,z-p.z)>=3.1)
      }
      previous.push(event)
    }
  }
  assert.ok(previous.length>=12)
})

test('variable sampling, direct seeking and reversing across expiry preserve results',()=>{
  const sample=createSlams(field.distance,{style:'storm'}).sample
  for(const t of [0,.016, .23,.65,1.9,4.23,1.4,-.3,24.09,24.43]){
    assert.deepEqual(sample(t),createSlams(field.distance,{style:'storm'}).sample(t))
  }
  const retained=sample(0)
  const snapshot=structuredClone(retained)
  const event=retained[0],end=event.birth+1.85
  assert.ok(sample(end-.0001).some(e=>e.seed===event.seed))
  assert.ok(!sample(end).some(e=>e.seed===event.seed))
  assert.ok(sample(end-.0001).some(e=>e.seed===event.seed))
  assert.deepEqual(retained,snapshot)
  assert.throws(()=>sample(NaN),RangeError)
})

test('replacing an SDF invalidates live plumes, and scale zero prevents new ones',()=>{
  const f=createInteractionField({size:257,style:'storm',swellScale:1})
  const sample=createSlams(f.distance,{style:'storm'}).sample
  assert.deepEqual(sample(0),[])
  f.setRocks(rocks)
  const expected=sample(.75)
  assert.ok(expected.length>0)
  f.setRocks([])
  assert.deepEqual(sample(.75),[])
  f.setRocks(rocks)
  assert.deepEqual(sample(.75),expected)
  assert.deepEqual(createSlams(f.distance,{style:'storm',swellScale:0}).sample(.75),[])
  f.dispose()
})

test('default orbit sees intermittent large storm plumes, with rare weak events in reef swell',()=>{
  const camera=new PerspectiveCamera(46,16/9,.1,1100)
  camera.position.set(9,5,14)
  camera.lookAt(0,.85,0)
  camera.updateMatrixWorld()
  const p=new Vector3()
  function visible(a:Slam){
    p.set(a.x,a.y+1.4,a.z).project(camera)
    return Math.abs(p.x)<1 && Math.abs(p.y)<1 && Math.abs(p.z)<1
  }
  const storm=createSlams(field.distance,{style:'storm'}).sample,reef=createSlams(field.distance,{style:'reef'}).sample
  let tall=0,calm=0
  const n=240
  for(let i=0;i<n;i++){
    tall+=storm(i/24).filter(a=>a.strength>.45 && visible(a)).length
    calm+=reef(i/24).filter(visible).length
  }
  assert.ok(tall/n>=1 && tall/n<4,'unexpected hero plume density '+tall/n)
  assert.ok(calm/n<.8,'excessive calm water impacts '+calm/n)
})
test.after(()=>field.dispose())

test('one spray draw sleeps on empty shores, tracks rock changes and releases only owned resources',async()=>{
  const {Scene}=await import('three/webgpu')
  const {createRockSpray}=await import('../src/rock-spray')
  const scene=new Scene()
  const pool=createInteractionField({size:257,style:'storm'})
  const spray=createRockSpray(scene,pool.distance,{style:'storm'})
  spray.update(renderer,0)
  assert.equal(spray.mesh.visible,false)
  pool.setRocks(rocks)
  spray.update(renderer,.75)
  assert.ok(spray.mesh.geometry.instanceCount>0)
  spray.update(renderer,.75,{enabled:false})
  assert.equal(spray.mesh.geometry.instanceCount,0)
  spray.dispose()
  spray.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>spray.update(renderer,0),/disposed/)
  pool.setRocks([])
  pool.dispose()
})
