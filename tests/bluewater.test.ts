import { makeTestRenderer } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FrontSide, InstancedBufferGeometry, Mesh, PerspectiveCamera, Scene } from 'three/webgpu'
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

test('gale carries long swell under the shorter wind sea at full scale',()=>{
  const sea=createBluewater(new Scene(),bluewaterPreset('gale'))
  try{
    assert.ok(sea.waves.significantHeight>=9&&sea.waves.significantHeight<=12)
    const {coefficients:c,dispersion:d}=sea.waves.bands[0].spectrum
    let long=0,short=0
    for(let i=0;i<c.length;i+=4){
      const variance=2*(c[i]**2+c[i+1]**2)
      const period=2*Math.PI/d[i+2]
      if(period>10)long+=variance
      else if(period>4)short+=variance
    }
    assert.ok(long>2&&short>.8)
    assert.ok(4*Math.sqrt(long+short)>9)
  }finally{sea.dispose()}
})

test('breaking waves advance once per time and backend, independent of spray',()=>{
  const passes:object[]=[]
  const renderer=()=>makeTestRenderer(pass=>{
    if(!Array.isArray(pass)&&pass.name==='Carry spilling crests and entrained air')passes.push(pass)
  })
  const a=renderer(),b=renderer()
  for(const quality of ['medium','high'] as const){
    const preset=bluewaterPreset('gale',quality)
    const sea=createBluewater(new Scene(),{...preset,spray:false})
    try{
      sea.update(a,1)
      sea.update(a,1,{foam:0})
      sea.update(a,1.02)
      sea.update(a,-3)
      sea.update(b,-3)
      assert.equal(passes.length,quality==='high'?4:0)
    }finally{sea.dispose()}
  }
  assert.equal(passes[0],passes[2])
  assert.notEqual(passes[0],passes[1])
})

test('thick crest strips borrow the hull spectrum and survive disabling free spray',()=>{
  const scene=new Scene(),renderer=makeTestRenderer()
  const preset={...bluewaterPreset('gale'),size:128 as const}
  const plain=createBluewater(new Scene(),{...preset,breakingWaves:false})
  const gale=createBluewater(scene,preset)
  try{
    for(const [i,band] of gale.waves.bands.entries()){
      assert.deepEqual(band.spectrum.coefficients,plain.waves.bands[i].spectrum.coefficients)
    }
    gale.update(renderer,17,{spray:false})
    const lip=scene.getObjectByName('Overturning gale crests')
    assert.ok(lip instanceof Mesh&&lip.visible)
    assert.ok(lip.geometry instanceof InstancedBufferGeometry)
    assert.equal(lip.material.side,FrontSide)
    assert.ok(lip.geometry.index!.count*lip.geometry.instanceCount/3<=208896)
    assert.equal(scene.getObjectByName('Crest droplets')?.visible,false)
    const wet=scene.getObjectByName('Wet spectral lens')
    assert.ok(wet instanceof Mesh&&!wet.visible)
    gale.prepare(renderer,new PerspectiveCamera())
    assert.equal(wet.visible,true)
  }finally{plain.dispose();gale.dispose()}
  assert.equal(scene.children.length,0)
})
