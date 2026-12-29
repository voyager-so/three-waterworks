import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bluewaterPreset } from '../src/presets'
import { waveBands } from '../src/spectral/bands'
import { createSpectralProbe } from '../src/spectral/probe'
import { makeSpectrum, type Spectrum } from '../src/spectral/spectrum'

// Independent double-precision sum. Begin at arbitrary *material* points,
// then feed their fully displaced world coordinates into the inverse query.
function direct(bands:readonly Spectrum[],x:number,z:number,t:number){
  let X=x,Y=0,Z=z,vx=0,vy=0,vz=0,xx=1,xz=0,zz=1,hx=0,hz=0
  for(const {coefficients:c,dispersion:d} of bands){
    for(let i=0;i<c.length;i+=4){
      if(c[i]===0&&c[i+1]===0)continue
      const k=d[i],l=d[i+1],w=d[i+2],q=d[i+3]
      const phase=k*x+l*z-w*t
      const cs=Math.cos(phase),sn=Math.sin(phase)
      const re=2*(c[i]*cs-c[i+1]*sn)
      const im=2*(c[i]*sn+c[i+1]*cs)
      X-=im*k*q
      Y+=re
      Z-=im*l*q
      vx+=w*re*k*q
      vy+=w*im
      vz+=w*re*l*q
      xx-=re*k*k*q
      xz-=re*k*l*q
      zz-=re*l*l*q
      hx-=im*k
      hz-=im*l
    }
  }
  const nx=hz*xz-hx*zz,ny=xx*zz-xz*xz,nz=hx*xz-hz*xx
  const mag=Math.hypot(nx,ny,nz)
  return {x:X,z:Z,height:Y,vx,vy,vz,nx:nx/mag,ny:ny/mag,nz:nz/mag}
}

function locations(bands:readonly Spectrum[],count:number){
  let seed=19582
  const rand=()=>(seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296
  return Array.from({length:count},()=>{
    const t=rand()*150
    return {t,...direct(bands,500*(rand()-.5),500*(rand()-.5),t)}
  })
}

function measure(bands:readonly Spectrum[],points:ReturnType<typeof locations>,maxModes?:number){
  const probe=createSpectralProbe(bands,{maxModes})
  let h=0,v=0,angle=0,maxHeight=0,residual=0
  if(process.env.BENCH_PROBE){
    for(const p of points.slice(0,16))probe.sample(p.x,p.z,p.t)
  }
  const clock=process.threadCpuUsage??process.cpuUsage
  const before=clock()
  const start=performance.now()
  for(const p of points){
    const q=probe.sample(p.x,p.z,p.t)
    const n=q.normal
    const dv=Math.hypot(p.vx-q.velocity.x,p.vy-q.velocity.y,p.vz-q.velocity.z)
    const dot=n.x*p.nx+n.y*p.ny+n.z*p.nz
    h+=(p.height-q.height)**2
    v+=dv*dv
    angle+=Math.acos(Math.max(-1,Math.min(1,dot)))**2
    maxHeight=Math.max(maxHeight,Math.abs(p.height-q.height))
    residual=Math.max(residual,q.residual)
    assert.ok(Math.abs(Math.hypot(n.x,n.y,n.z)-1)<1e-10)
  }
  const us=(performance.now()-start)*1000/points.length
  const cpuUs=clock(before).user/points.length
  return {modes:probe.modeCount,variance:probe.retainedVariance,us,cpuUs,
    heightRMS:Math.sqrt(h/points.length),velocityRMS:Math.sqrt(v/points.length),
    degreesRMS:Math.sqrt(angle/points.length)*180/Math.PI,maxHeight,residual}
}

test('probe handles flat water, invalid coordinates and invalid mode limits',()=>{
  const s=makeSpectrum({size:128,length:64,minWavelength:130})
  const p=createSpectralProbe([s])
  assert.equal(p.retainedVariance,1)
  assert.equal(p.modeCount,0)
  assert.deepEqual(p.sample(0,0,0),{height:0,normal:{x:0,y:1,z:0},velocity:{x:0,y:0,z:0},residual:0})
  assert.throws(()=>p.sample(0,0,NaN),RangeError)
  assert.throws(()=>p.sample(NaN,0,0),RangeError)
  for(const limit of [0,-1,1.3,NaN])assert.throws(()=>createSpectralProbe([s],{maxModes:limit}),RangeError)
})

test('all modes recover exact positions, material velocity and slope after choppy displacement',()=>{
  const bands=[makeSpectrum({size:128,length:256,windSpeed:12,choppiness:.9,seed:5})]
  const result=measure(bands,locations(bands,50),Infinity)
  assert.ok(result.residual<=1e-5)
  assert.ok(result.maxHeight<1e-5)
  assert.ok(result.velocityRMS<1e-5)
  assert.ok(result.degreesRMS<.001)
})

test('sparse queries retain the bulk of a three-band reference ocean',()=>{
  const bands=[512,64,8].map((length,i)=>makeSpectrum({size:256,length,seed:1+1013*i,
    minWavelength:i===2?0:length/64,maxWavelength:i===0?Infinity:length/8}))
  const points=locations(bands,process.env.BENCH_PROBE?128:48)
  const result=measure(bands,points)
  if(process.env.BENCH_PROBE){
    for(const n of [128,256,512,1024,2048,4096,8192,Infinity]){
      console.log(measure(bands,points,n))
    }
  }
  assert.ok(result.variance>.99)
  assert.ok(result.heightRMS<.05)
  assert.ok(result.velocityRMS<.3)
  assert.ok(result.degreesRMS<12)
})


test('a single travelling wave gives the expected normal and particle velocity',()=>{
  const wave=makeSpectrum({size:4,length:2*Math.PI,minWavelength:99})
  wave.coefficients[4]=.25
  wave.dispersion.set([1,0,2,.6],4)
  const p=createSpectralProbe([wave])
  const crest=p.sample(1,0,.5)
  assert.ok(Math.abs(crest.height-.5)<1e-6)
  assert.ok(Math.abs(crest.velocity.x-.6)<1e-6)
  assert.ok(Math.abs(crest.velocity.y)<1e-6)
  const mid=p.sample(Math.PI/2-.3,0,0)
  assert.ok(Math.abs(mid.height)<1e-5)
  assert.ok(Math.abs(mid.velocity.y-1)<1e-6)
  assert.ok(Math.abs(mid.normal.x-1/Math.sqrt(5))<1e-5)
  assert.equal(mid.velocity.z,0)
})

test('phase stays periodic across thousands of ocean tiles',()=>{
  const band=makeSpectrum({size:128,length:512})
  const probe=createSpectralProbe([band])
  const a=probe.sample(12.5,-3,5)
  const b=probe.sample(12.5+512*3000,-3-512*1800,5)
  assert.ok(Math.abs(a.height-b.height)<1e-8)
  assert.ok(Math.abs(a.velocity.z-b.velocity.z)<1e-8)
})

test('bounded rankings and cheaper contact samples match a full stable sort',()=>{
  const bands=[64,512].map(length=>makeSpectrum({size:32,length,seed:length}))
  const full=createSpectralProbe(bands,{maxModes:Infinity})
  for(const maxModes of [1,2,17,250,4096]){
    const subset=createSpectralProbe(bands,{maxModes})
    assert.equal(subset.modeCount,Math.min(full.modeCount,maxModes))
    assert.deepEqual(subset.sample(2,-1,9),full.sample(2,-1,9,{modeLimit:maxModes}))
  }
  for(const n of [0,1.3,NaN,-2])assert.throws(()=>full.sample(0,0,0,{modeLimit:n}),RangeError)
})

test('a mode cutoff through an energy tie selects the first travelling wave',()=>{
  const wave=makeSpectrum({size:4,length:2*Math.PI,minWavelength:99})
  wave.coefficients.set([.1,0,0,0,.25,0,0,0,-.25,0,0,0],0)
  assert.equal(createSpectralProbe([wave],{maxModes:1}).sample(0,0,0).height,.5)
})

test('the cutter probe follows the short-fetch storm and its crossing swell',()=>{
  const storm=bluewaterPreset('storm')
  const sea=waveBands(storm,true)
  try{
    const spectra=sea.bands.map(b=>b.spectrum)
    const points=locations(spectra,64)
    const result=measure(spectra,points,4096)
    assert.ok(result.variance>.98&&result.heightRMS<.09)
  }finally{sea.dispose()}
})

test('the hull probe recovers displaced points on a full gale',()=>{
  const sea=waveBands(bluewaterPreset('gale'),true)
  try{
    const spectra=sea.bands.map(b=>b.spectrum)
    const result=measure(spectra,locations(spectra,64),4096)
    assert.ok(result.variance>.98&&result.heightRMS<.09)
  }finally{sea.dispose()}
})
