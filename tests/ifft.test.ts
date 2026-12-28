import { test } from 'node:test'
import assert from 'node:assert/strict'
import { StorageBufferAttribute, type WebGPURenderer } from 'three/webgpu'
import { createInverseFFT, type FFTSize } from '../src/spectral/ifft'

test('FFT validates domain and packed complex buffers',()=>{
  const valid=new StorageBufferAttribute(128*128,4)
  assert.throws(()=>createInverseFFT(384 as FFTSize,valid),RangeError)
  assert.throws(()=>createInverseFFT(256,valid),RangeError)
  assert.throws(()=>createInverseFFT(128,new StorageBufferAttribute(128*128,2)),RangeError)
  assert.throws(()=>createInverseFFT(128,valid,new StorageBufferAttribute(4,4)),RangeError)
  assert.throws(()=>createInverseFFT(128,valid,new StorageBufferAttribute(new Uint32Array(128*128*4),4)),RangeError)
})

test('FFT uses two full-workgroup dispatches and borrows the caller buffers',()=>{
  for(const n of [128,256,512] as const){
    const src=new StorageBufferAttribute(n*n,4)
    const dst=new StorageBufferAttribute(n*n,4)
    let external=0,releases=0
    src.addEventListener('dispose',()=>external++)
    dst.addEventListener('dispose',()=>external++)
    const fft=createInverseFFT(n,src,dst)
    assert.equal(fft.passes.length,2)
    for(const pass of fft.passes){
      pass.addEventListener('dispose',()=>releases++)
      assert.deepEqual(pass.dispatchSize,[n,1,1])
      assert.equal(pass.workgroupSize[0],n/4)
      assert.equal(pass.count,null)
    }
    fft.dispose()
    fft.dispose()
    assert.equal(releases,2)
    assert.equal(external,0)
    assert.throws(()=>fft.run({} as WebGPURenderer),/disposed/)
  }
})

test('FFT borrows a distinct correctly shaped workspace for serial dispatch pairs',()=>{
  const n=128
  const src=new StorageBufferAttribute(n*n,4)
  const dst=new StorageBufferAttribute(n*n,4)
  const workspace=new StorageBufferAttribute(n*n,4)
  let releases=0
  workspace.addEventListener('dispose',()=>releases++)
  assert.throws(()=>createInverseFFT(n,src,dst,src),/alias/)
  assert.throws(()=>createInverseFFT(n,src,dst,dst),/alias/)
  assert.throws(()=>createInverseFFT(n,src,dst,new StorageBufferAttribute(n*n,2)),RangeError)
  const first=createInverseFFT(n,src,src,workspace)
  const second=createInverseFFT(n,dst,dst,workspace)
  first.dispose()
  second.dispose()
  assert.equal(releases,0)
  workspace.dispose()
  assert.equal(releases,1)
})
