import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeSpectrum } from '../src/spectral/spectrum.js'
import { DataUtils } from 'three/webgpu'
import { glintMoments, slopeLoss } from '../src/spectral/glints.js'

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
