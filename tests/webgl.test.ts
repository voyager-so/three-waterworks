import assert from 'node:assert/strict'
import test from 'node:test'
import {type DataTexture,LinearMipmapLinearFilter,RepeatWrapping,Scene} from 'three'
import {createOcean,detectWaterCapabilities,oceanPreset} from '../src/webgl/index.js'
import {sampleWavesAt} from '../src/waves.js'

test('the WebGL ocean shares the rendered wave parameters with CPU probes',()=>{
  const scene=new Scene()
  const ocean=createOcean(scene,{style:'sunset',swellScale:.85,meshDensity:1})
  ocean.update(4.23,{foam:.75})
  assert.equal(ocean.time,4.23)
  assert.equal(ocean.mesh.material.uniforms.clock.value,4.23)
  for(const [x,z] of [[0,0],[9.2,-13.1],[26,17],[-7,11]]){
    const sample=ocean.sample(x,z)
    assert.deepEqual(sample,sampleWavesAt(x,z,4.23,'sunset',.85))
    assert.equal(ocean.elevation(x,z),sample.height)
    const dx=(ocean.elevation(x+.001,z)-ocean.elevation(x-.001,z))/.002
    assert.ok(Math.abs(dx+sample.normal.x/sample.normal.y)<.00001)
  }
  const x=43,z=10
  const sloped=ocean.sample(x,z)
  const dx=(ocean.elevation(x+.001,z)-ocean.elevation(x-.001,z))/.002
  assert.ok(Math.abs(dx+sloped.normal.x/sloped.normal.y)<.00001)
  assert.equal(Math.abs(ocean.elevation(130,0)),0)
  ocean.dispose()
  ocean.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>ocean.update(2),/disposed/)
})

test('WebGL presets and bed grids validate and have independent ownership',()=>{
  assert.equal(oceanPreset('storm','low').windRipples,false)
  assert.equal(oceanPreset('storm','high').windRipples,true)
  const scene=new Scene(),heights=new Float32Array([-2,-1,1,2])
  const terrain={width:2,height:2,heights,bounds:[-1,-1,1,1] as const}
  const ocean=createOcean(scene,{...oceanPreset('storm','low'),sky:false,terrain})
  const material=ocean.mesh.material
  assert.equal(scene.children.length,1)
  assert.deepEqual(material.uniforms.bed.value.image.data,heights)
  heights[0]=3
  assert.equal(material.uniforms.bed.value.image.data[0],-2)
  assert.throws(()=>createOcean(scene,{terrain:{...terrain,width:3}}),/height grid/)
  assert.throws(()=>ocean.update(-1,{foam:NaN}),/Invalid foam/)
  assert.equal(ocean.time,0)
  ocean.dispose()
})

test('the capability report is safe in an environment without a browser',async()=>{
  const report=await detectWaterCapabilities()
  assert.equal(report.backend,'static')
  assert.ok(report.missing.includes('live ocean rendering'))
})

test('WebGL detail tiles carry periodic slopes, their second moment and independent foam',()=>{
  const scene=new Scene()
  const ocean=createOcean(scene,oceanPreset('storm','high'))
  const {longPatch,shortPatch}=ocean.mesh.material.uniforms
  const tiles=[longPatch.value,shortPatch.value] as DataTexture[]
  assert.notDeepEqual(tiles[0].image.data,tiles[1].image.data)
  let released=0
  for(const tile of tiles){
    tile.addEventListener('dispose',()=>released++)
    assert.equal(tile.wrapS,RepeatWrapping)
    assert.equal(tile.wrapT,RepeatWrapping)
    assert.equal(tile.minFilter,LinearMipmapLinearFilter)
    assert.ok(tile.generateMipmaps)
    const {data,width,height}=tile.image
    assert.ok(data)
    assert.deepEqual([width,height],[256,256])
    let power=0,stored=0,foam=0
    for(let i=0;i<data.length;i+=4){
      power+=(data[i]/127.5-1)**2+(data[i+1]/127.5-1)**2
      stored+=data[i+2]/255
      foam+=(data[i+3]/255-.5)**2
    }
    assert.ok(Math.abs(power/(width*height)-.09)<.001)
    assert.ok(Math.abs(stored-power)/power<.005)
    assert.ok(foam/(width*height)>.02)
  }
  ocean.dispose()
  ocean.dispose()
  assert.equal(released,2)
  const low=createOcean(scene,oceanPreset('storm','low'))
  assert.equal(low.mesh.material.uniforms.longPatch.value,null)
  assert.equal(low.mesh.material.uniforms.shortPatch.value,null)
  low.dispose()
})
