import { makeTestRenderer } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene } from 'three/webgpu'
import { bluewaterPreset, createBluewater, createInteractionField } from '../src'

test('spectral ocean owns its sky, textures and drift while borrowing a pool',()=>{
  const scene=new Scene()
  const interaction=createInteractionField({size:129,style:'storm',swellScale:0})
  const sea=createBluewater(scene,{interaction,size:128})
  const renderer=makeTestRenderer()
  let released=0
  for(const band of sea.waves.bands){
    for(const map of [band.shape,band.slope]){
      map.addEventListener('dispose',()=>released++)
    }
  }
  sea.update(renderer,1,{spray:false})
  assert.equal(scene.children.filter(m=>m.visible).length,2)
  sea.update(renderer,1,{spray:true})
  assert.equal(scene.children.filter(m=>m.visible).length,4)
  sea.dispose()
  sea.dispose()
  assert.equal(scene.children.length,0)
  assert.equal(released,6)
  assert.throws(()=>sea.update(renderer,2),/disposed/)
  interaction.splash(0,0)
  interaction.dispose()
})

test('a moving reflection plane follows the waterline and rejects malformed hulls',()=>{
  const scene=new Scene()
  const sea=createBluewater(scene,{size:128,reflections:true})
  const target=scene.getObjectByName('Spectral ocean')!.children[0]
  sea.setVessel(0,2,.8,-.55,13.1,4)
  assert.equal(target.position.y,-.55)
  assert.throws(()=>sea.setVessel(0,2,.8,NaN,13.1,4),RangeError)
  assert.throws(()=>sea.setVessel(0,2,.8,0,13.1,0),RangeError)
  sea.dispose()
  assert.equal(scene.children.length,0)
})

test('Bluewater updates both detail grids once per instant on high quality or opt-in',()=>{
  for(const options of [
    {size:128,meshDensity:4},
    {size:256,meshDensity:8},
    {size:128,meshDensity:4,ripples:true},
    {size:256,meshDensity:8,ripples:false},
  ] as const){
    const sea=createBluewater(new Scene(),{...options,spray:false})
    let count=0
    const renderer=makeTestRenderer(passes=>{
      if(Array.isArray(passes)&&passes[0].name==='Ripple evolution'){
        const layer=['Ripple evolution','Inverse FFT rows','Inverse FFT columns','Ripple slope moments']
        assert.deepEqual(passes.map(p=>p.name),[...layer,...layer])
        assert.equal(passes[1],passes[5])
        assert.equal(passes[2],passes[6])
        assert.notEqual(passes[3],passes[7])
        count++
      }
    })
    sea.update(renderer,1)
    sea.update(renderer,1)
    sea.update(renderer,2)
    const enabled='ripples' in options?options.ripples:options.size===256
    assert.equal(count,enabled?2:0)
    sea.dispose()
  }
})

test('storm appearance preserves explicit wind, fetch and swell overrides',()=>{
  const storm=bluewaterPreset('storm','medium')
  assert.equal(storm.seaAge,'young')
  assert.equal(storm.lowOvercast,true)
  assert.equal(storm.fetch,20000)
  assert.ok(storm.swell)
  assert.notEqual(storm.swell,bluewaterPreset('storm').swell)
  const physical={size:128 as const,meshDensity:4,windSpeed:11,fetch:10000,swell:undefined,
    direction:1.04,choppiness:1.5}
  const custom=createBluewater(new Scene(),{...storm,...physical})
  const original=createBluewater(new Scene(),physical)
  try{
    for(const [i,band] of custom.waves.bands.entries()){
      assert.deepEqual(band.spectrum.coefficients,original.waves.bands[i].spectrum.coefficients)
    }
  }finally{custom.dispose();original.dispose()}
})
