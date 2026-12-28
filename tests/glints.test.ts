import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeSpectrum } from '../src/spectral/spectrum.js'
import { DataUtils } from 'three/webgpu'
import { capillaries, glintMoments, slopeBudget, slopeLoss } from '../src/spectral/glints.js'

test('a flat short band adds no broadening, a flat sea has no exposure sweep',()=>{
  const still={spectrum:makeSpectrum({size:128,length:8,minWavelength:100})}
  assert.deepEqual(glintMoments([still]).toArray(),[0,0,0])
  const swell={spectrum:makeSpectrum({size:128,length:512})}
  const residual=glintMoments([swell,still])
  assert.equal(residual.x,0)
  assert.ok(residual.y>0)
  assert.equal(residual.z,0)
})

test('slope-weighted phase speed is independent of modal amplitude',()=>{
  const spectrum=makeSpectrum({size:4,length:8,minWavelength:100})
  spectrum.coefficients[4]=.003
  spectrum.dispersion.set([3,4,10,1],4)
  const a=glintMoments([{spectrum}])
  assert.ok(Math.abs(a.x-.02*.73*2)<1e-8)
  spectrum.coefficients[4]*=2
  const b=glintMoments([{spectrum}])
  assert.equal(a.x,b.x)
  assert.equal(2*a.y,b.y)
  assert.equal(4*a.z,b.z)
})

test('offshore footprint in metres and variance remain bounded at each FFT resolution',()=>{
  for(const size of [128,256,512]){
    const bands=[512,64,8].map((length,i)=>({spectrum:makeSpectrum({
      size,length,seed:1+1013*i,windSpeed:14,direction:1.04,fetch:140000,choppiness:1.35,
      minWavelength:i===2?0:length/64,maxWavelength:i===0?Infinity:length/8,
    })}))
    const {x,y,z}=glintMoments(bands)
    assert.ok(x>.006&&x<.017&&y>.006&&y<.02)
    assert.ok(z>.0003&&z<=.0015)
  }
})

test('slope mips transfer both wind axes monotonically and recover the modal variance',()=>{
  const bands=[512,64,8].map(length=>({spectrum:makeSpectrum({size:128,length,direction:0})}))
  const along=slopeLoss(bands,0),across=slopeLoss(bands,Math.PI/2)
  const read=(map:typeof along)=>Array.from(map.image.data!,DataUtils.fromHalfFloat)
  const a=read(along),b=read(across)
  for(let i=0;i<a.length;i++){
    assert.equal(a[i],b[i^1])
    if(i>=4)assert.ok(a[i]>=a[i-4])
  }
  const expected=[0,0,0,0]
  for(const [j,{spectrum}] of bands.entries()){
    const {coefficients:c,dispersion:d}=spectrum
    for(let i=0;i<c.length;i+=4){
      const energy=2*(c[i]**2+c[i+1]**2)
      for(let axis=0;axis<2;axis++)expected[(j===2?2:0)+axis]+=energy*d[i+axis]**2
    }
  }
  for(const [i,total] of expected.entries()){
    assert.ok(total>0&&a[i]<total)
    assert.ok(Math.abs(a[a.length-4+i]/total-1)<.0011)
  }
  along.dispose()
  across.dispose()
})

test('close capillaries transfer frequencies above 30 Hz entirely to roughness',()=>{
  const lengths=capillaries.map(m=>2*Math.PI/Math.hypot(m.x,m.z))
  assert.ok(Math.abs(Math.max(...lengths)-.1)<1e-8)
  assert.ok(Math.abs(Math.min(...lengths)-.005)<1e-8)
  let resolved=0,unresolved=0
  for(const {x,z,omega,transfer} of capillaries){
    const k=Math.hypot(x,z)
    assert.ok(Math.abs(omega**2/k-9.81-.073/1025*k*k)<1e-9)
    assert.ok(transfer>=0&&transfer<=1)
    if(omega>=60*Math.PI){
      assert.equal(transfer,0)
      unresolved++
    }else if(transfer>.5)resolved++
  }
  assert.ok(resolved>=8&&unresolved>=4)
})

test('short waves share the residual Cox-Munk slope power after the seeded gravity bands',()=>{
  for(const speed of [3.5,14,21]){
    const bands=[512,64,8].map((length,i)=>({spectrum:makeSpectrum({
      size:256,length,seed:1+1013*i,windSpeed:speed,direction:1.04,fetch:140000,
      minWavelength:i===2?0:length/64,maxWavelength:i===0?Infinity:length/8,
    })}))
    const {weight,rms}=slopeBudget(bands,speed)
    assert.ok(weight>0&&weight<=1&&rms>0)
    let total=rms*rms
    for(const [j,{spectrum:{coefficients:c,dispersion:d}}] of bands.entries()){
      let power=0,cross=0
      for(let i=0;i<c.length;i+=4){
        const e=2*(c[i]**2+c[i+1]**2)
        power+=e*(d[i]**2+d[i+1]**2)
        cross+=e*(d[i]*Math.sin(1.04)-d[i+1]*Math.cos(1.04))**2
      }
      if(j===2)assert.ok(cross/power>.35&&cross/power<.5)
      total+=power*(j===2?weight**2:1)
    }
    assert.ok(Math.abs(total-(.003+.00512*speed/.9766))<1e-9)
  }
})
