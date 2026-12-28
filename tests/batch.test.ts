import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ComputeNode, WebGPURenderer } from 'three/webgpu'
import { createWaveBands } from '../src/spectral/bands'
import { createSpectrumPass, makeSpectrum } from '../src/spectral/spectrum'

test('ocean submits one ordered reusable batch and retains single-band updates',()=>{
  const waves=createWaveBands({size:128})
  const calls:ComputeNode[][]=[]
  const renderer={compute(nodes:ComputeNode[]){calls.push(nodes)}} as unknown as WebGPURenderer
  waves.update(renderer,1)
  waves.update(renderer,1)
  waves.update(renderer,0)
  assert.equal(calls.length,2)
  assert.equal(calls[0].length,18)
  assert.equal(calls[0],calls[1])
  assert.equal(new Set(calls[0]).size,18)
  let disposed=0
  for(const node of calls[0])node.addEventListener('dispose',()=>disposed++)
  for(const [i,band] of waves.bands.entries()){
    band.update(renderer,2,{elapsed:.016})
    assert.equal(calls[i+2].length,6)
    calls[i+2].forEach((p,j)=>assert.equal(p,calls[0][i*6+j]))
  }
  waves.dispose()
  waves.dispose()
  assert.equal(disposed,18)
  assert.throws(()=>waves.bands[0].update(renderer,2,{elapsed:.016}),/disposed/)
})

test('standalone spectrum pass remains a single compute node',()=>{
  const spectrum=makeSpectrum({size:128,length:16})
  const pass=createSpectrumPass(spectrum)
  let calls=0
  const renderer={compute(node:ComputeNode){assert.ok(!Array.isArray(node));calls++}} as unknown as WebGPURenderer
  assert.throws(()=>pass.update(renderer,Infinity),RangeError)
  pass.update(renderer,0)
  pass.dispose()
  pass.dispose()
  assert.throws(()=>pass.update(renderer,0),/disposed/)
  assert.equal(calls,1)
})
