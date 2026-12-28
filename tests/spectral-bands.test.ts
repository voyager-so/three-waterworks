import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWaveBands, waveBands } from '../src/spectral/bands'
import type { WebGPURenderer } from 'three/webgpu'

test('cascades partition the wavelengths and skip paused frames',()=>{
  const waves=createWaveBands({size:128})
  const intervals=[[8,Infinity],[1,8],[0,1]]
  for(const [i,{spectrum:{length,dispersion,size}}] of waves.bands.entries()){
    const [min,max]=intervals[i]
    for(let j=0;j<dispersion.length;j+=4){
      if(!dispersion[j+2])continue
      const wavelength=length/Math.hypot(Math.min(j/4%size,size-j/4%size),Math.min(Math.floor(j/4/size),size-Math.floor(j/4/size)))
      assert.ok(wavelength>=min&&wavelength<max)
    }
  }
  assert.ok(waves.significantHeight>1&&waves.significantHeight<4)
  let calls=0
  const renderer={compute(){calls++}} as unknown as WebGPURenderer
  waves.update(renderer,0)
  const single=calls
  assert.ok(single>0)
  waves.update(renderer,0)
  assert.equal(calls,single)
  waves.update(renderer,.5)
  assert.equal(calls,single*2)
  waves.dispose()
  waves.dispose()
  assert.throws(()=>waves.update(renderer,0),/disposed/)
})

test('a crossing swell adds only long modes and preserves Hermitian packing and dispersion',()=>{
  const base={size:128 as const,direction:0,seed:7}
  const swell={direction:Math.PI,windSpeed:11,fetch:200000}
  const wind=createWaveBands(base),crossed=createWaveBands({...base,swell})
  try{
    assert.ok(crossed.significantHeight>wind.significantHeight)
    for(const i of [1,2])assert.deepEqual(crossed.bands[i].spectrum,wind.bands[i].spectrum)
    const {size:n,coefficients:c,dispersion:d}=crossed.bands[0].spectrum
    const plain=wind.bands[0].spectrum
    assert.deepEqual(d,plain.dispersion)
    let changed=0
    for(let z=0;z<n;z++)for(let x=0;x<n;x++){
      const i=4*(z*n+x),j=4*((n-z)%n*n+(n-x)%n)
      assert.equal(c[i],c[j+2])
      assert.ok(c[i+1]===-c[j+3])
      if(c[i]===plain.coefficients[i]&&c[i+1]===plain.coefficients[i+1])continue
      assert.ok(d[i]<=0&&Math.hypot(d[i],d[i+1])<=2*Math.PI/32+1e-7)
      changed++
    }
    assert.ok(changed>100)
  }finally{wind.dispose();crossed.dispose()}
  for(const invalid of [{direction:Infinity},{windSpeed:-1},{fetch:0}]){
    assert.throws(()=>createWaveBands({...base,swell:{...swell,...invalid}}),RangeError)
  }
})

test('short fetch moves the crossover to the finer grid without overlap',()=>{
  const sea=waveBands({size:256,windSpeed:21,fetch:6000},true)
  try{
    const [long,middle]=sea.bands
    // Compare the same physical modes in the two periodic domains.
    for(let i=4;i<=8;i++){
      const coarse=long.spectrum.dispersion[4*8*i+2]
      const fine=middle.spectrum.dispersion[4*i+2]
      assert.notEqual(coarse>0,fine>0)
      if(i===6)assert.ok(fine>0)
    }
  }finally{sea.dispose()}
})
