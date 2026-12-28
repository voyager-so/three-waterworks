import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWaveBands } from '../src/spectral/bands'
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
