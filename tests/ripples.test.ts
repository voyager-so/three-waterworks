import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LinearMipmapLinearFilter, RepeatWrapping, type WebGPURenderer } from 'three/webgpu'
import { createRipples } from '../src/detail/ripples.js'

const options={size:128,tile:1.25,windSpeed:8,direction:0} as const

test('ripple bands reject invalid scales and winds',()=>{
  for(const change of [{tile:.02},{direction:NaN},{windSpeed:-1},{maxWavelength:Infinity}]){
    assert.throws(()=>createRipples({...options,...change}),RangeError)
  }
})

test('ripple moments repeat and regenerate on seek, backend change and failed submit',()=>{
  const waves=createRipples(options)
  const {slope}=waves
  assert.equal(waves.tile,options.tile)
  assert.equal(slope.generateMipmaps,true)
  assert.equal(slope.minFilter,LinearMipmapLinearFilter)
  assert.equal(slope.wrapS,RepeatWrapping)
  assert.equal(slope.wrapT,RepeatWrapping)
  let updates=0,disposed=0
  slope.addEventListener('dispose',()=>disposed++)
  const renderer={backend:{},compute(){
    if(++updates===3)throw Error('submit')
  }} as unknown as WebGPURenderer
  waves.update(renderer,0)
  waves.update(renderer,0)
  waves.update(renderer,1)
  assert.equal(updates,2)
  assert.throws(()=>waves.update(renderer,0),/submit/)
  waves.update(renderer,0)
  waves.update({...renderer,backend:{}} as unknown as WebGPURenderer,0)
  assert.equal(updates,5)
  assert.throws(()=>waves.update(renderer,NaN),RangeError)
  waves.dispose()
  waves.dispose()
  assert.equal(disposed,1)
  assert.throws(()=>waves.update(renderer,1),/disposed/)
})
