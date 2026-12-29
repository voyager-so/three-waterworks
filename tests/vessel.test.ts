import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Object3D, Vector3 } from 'three/webgpu'
import { bluewaterPreset } from '../src/presets'
import { waveBands } from '../src/spectral/bands'
import { createLiveVessel, createVesselMotion } from '../demo/vessel'
import { createSpectralProbe } from '../src/spectral/probe'
import { makeSpectrum } from '../src/spectral/spectrum'

test('vessel heading follows its velocity and hull remains inside the interactive patch',()=>{
  const root=new Object3D()
  const motion=createVesselMotion(root,createSpectralProbe([]))
  assert.throws(()=>motion.update(NaN),RangeError)
  const p=new Vector3()
  for(let i=0;i<=400;i++){
    const s=motion.update(i*.1)
    const speed=Math.hypot(s.vx,s.vz)
    assert.ok(speed>7&&speed<9)
    assert.ok(Math.abs(s.x)<=23&&Math.abs(s.z)<=23)
    assert.ok(s.heave>0&&s.pitch<0&&s.roll<0)
    assert.ok(s.impact===0)
    p.set(0,0,1).applyQuaternion(root.quaternion)
    assert.ok(Math.abs(s.vx*p.z-s.vz*p.x)<1e-10)
    for(const x of [-2.125,2.125])for(const z of [-7,7])for(const y of [-.96,1.6]){
      p.set(x,y,z).applyQuaternion(root.quaternion).add(root.position)
      assert.ok(Math.max(Math.abs(p.x),Math.abs(p.z))<28)
    }
  }
})

test('spring integration is independent of render frame timings and supports seeking',()=>{
  const wave=makeSpectrum({size:16,length:128})
  const probe=createSpectralProbe([wave])
  const a=createVesselMotion(new Object3D(),probe)
  const b=createVesselMotion(new Object3D(),probe)
  const start=a.update(0)
  b.update(0)
  for(let j=0;j<8;j++){
    for(let i=1;i<35;i++)a.update(j*.5+i*.5/35)
    b.update(j*.5+.046)
    b.update(j*.5+.31)
    assert.deepEqual(a.update((j+1)*.5),b.update((j+1)*.5))
  }
  assert.deepEqual(a.update(0),start)
  assert.deepEqual(a.update(10000),b.update(10000))
})

test('cutter heave follows the encountered sea, with finite attitude and localized bow slams',()=>{
  const bench=!!process.env.BENCH_VESSEL
  const bands=[512,64,8].map((length,i)=>makeSpectrum({size:256,length,seed:1+1013*i,
    windSpeed:14,direction:1.04,fetch:140000,choppiness:1.35,
    minWavelength:i===2?0:length/64,maxWavelength:i===0?Infinity:length/8}))
  const probe=createSpectralProbe(bands,{maxModes:bench?4096:768})
  const root=new Object3D()
  const motion=createVesselMotion(root,probe)
  const p=new Vector3()
  const N=bench?1800:330
  let sum2=0,sea2=0,hmax=0,pmax=0,rmax=0,peak=0,mean=0,slams=0,extent=0,submerge=0
  for(let i=0;i<N;i++){
    const t=i/30
    const s=motion.update(t)
    const water=probe.sample(s.x,s.z,t).height
    const error=s.heave-water
    sum2+=error*error
    sea2+=water*water
    hmax=Math.max(hmax,Math.abs(error))
    pmax=Math.max(pmax,Math.abs(s.pitch))
    rmax=Math.max(rmax,Math.abs(s.roll))
    peak=Math.max(peak,s.impact)
    mean+=s.impact
    if(s.impact>.1)slams++
    for(const x of [-2.125,2.125])for(const z of [-7,7])for(const y of [-.96,1.6]){
      p.set(x,y,z).applyQuaternion(root.quaternion).add(root.position)
      extent=Math.max(extent,Math.abs(p.x),Math.abs(p.z))
    }
    if(bench){
      p.set(0,0,5.25).applyQuaternion(root.quaternion).add(root.position)
      submerge=Math.max(submerge,probe.sample(p.x,p.z,t).height-p.y)
    }
  }
  const error=Math.sqrt(sum2/N)
  if(bench)console.log({error,sea:Math.sqrt(sea2/N),hmax,pmax,rmax,peak,mean:mean/N,slams:slams/N,extent,submerge})
  assert.ok(error<.35&&sum2<.3*sea2)
  assert.ok(pmax<.47&&rmax<.59)
  assert.ok(peak>0&&peak<=1&&mean/N<.5)
  assert.ok(extent<28)
})

test('cutter heave tracks both the developed sea and the young crossing sea',()=>{
  const storm=bluewaterPreset('storm')
  for(const state of [
    {windSpeed:14,fetch:140000,direction:1.04,choppiness:1.35},
    {...storm,windSpeed:14,choppiness:1.35},
    storm,
  ]){
    const sea=waveBands(state,true)
    try{
      const probe=createSpectralProbe(sea.bands.map(b=>b.spectrum))
      const motion=createVesselMotion(new Object3D(),probe)
      let error=0,energy=0
      for(let i=0;i<300;i++){
        const t=i/30
        const s=motion.update(t)
        const h=probe.sample(s.x,s.z,t).height
        error+=(s.heave-h)**2
        energy+=h*h
      }
      assert.ok(error<.15*energy&&Math.sqrt(error/300)<.2)
    }finally{sea.dispose()}
  }
})

test('a wider cutter turn follows the same speed law with less banking',()=>{
  const root=new Object3D(),probe=createSpectralProbe([])
  assert.throws(()=>createVesselMotion(root,probe,0),RangeError)
  const training=createVesselMotion(root,probe)
  const offshore=createVesselMotion(new Object3D(),probe,62)
  for(const t of [0,1,1.125,2,8,19,32]){
    const a=training.update(t),b=offshore.update(t)
    assert.ok(Math.abs(Math.hypot(b.x+7.2,b.z+10)-62)<1e-9)
    assert.ok(Math.abs(Math.hypot(a.vx,a.vz)-Math.hypot(b.vx,b.vz))<1e-9)
    assert.ok(b.roll<0&&b.roll>a.roll)
  }
})

test('a gale drives the bow up on entry and releases pressure on exit',()=>{
  const probe=createSpectralProbe([])
  const sample=probe.sample
  probe.sample=(x,z,t)=>({...sample(x,z,t),height:z>4&&t>0&&t<.2?.8:0})
  const track={x:0,z:0,vx:0,vz:0,speed:0,heading:0,yawRate:0}
  const boat=createLiveVessel(new Object3D(),probe,track,true)
  boat.tick(1/30,track)
  const entry=boat.display(track,1)
  assert.ok(entry.impact>.9&&entry.pitch<0&&entry.heave>0)
  for(let i=2;i<=36;i++)boat.tick(i/30,track)
  assert.ok(boat.display(track,1).impact<.05)
})
