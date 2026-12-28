import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Scene} from 'three/webgpu'
import {createRuntime} from '../demo/runtime'
import {oceanSettings} from '../demo/ocean-settings'

test('grid overrides change the rendered mesh without changing the solver',()=>{
  const params=new URLSearchParams('meshDensity=2&reflectionScale=.25&waveShadows=off')
  for(const id of ['reef','offshore'] as const){
    const scene=new Scene()
    const water=oceanSettings(id,params)
    const runtime=createRuntime(scene,id,true,true,{water})
    try{
      const side=id==='reef'?96:64
      const mesh=id==='reef'?runtime.ocean!.mesh:scene.getObjectByName('Spectral ocean')
      assert.ok(mesh&&'geometry' in mesh)
      assert.equal((mesh.geometry as {index:{count:number}}).index.count,6*(2*side)**2)
      if(id==='offshore'){
        assert.equal(runtime.waterSettings!.waveShadows,false)
        assert.equal(runtime.waterSettings!.reflectionScale,undefined)
        assert.deepEqual(runtime.grid,[256,256])
      }else{
        assert.equal(runtime.waterSettings!.reflectionScale,.25)
        assert.equal(runtime.waterSettings!.waveShadows,undefined)
        assert.equal(runtime.grid,runtime.ocean!.simulation.size)
      }
    }finally{runtime.dispose()}
  }
})

test('reef settings actually install the depth-driven swell',()=>{
  const runtime=createRuntime(new Scene(),'reef',true,false,{shoaling:true})
  try{
    assert.equal(runtime.shoaling,true)
    assert.ok(Number.isFinite(runtime.elevation(12,-6)))
  }finally{runtime.dispose()}
})

test('wind speed and crossing swell links tune offshore and rescue only',()=>{
  const params=new URLSearchParams('windSpeed=20&crossSwell=on')
  for(const id of ['offshore','rescue']){
    assert.deepEqual(oceanSettings(id,params),{windSpeed:20,crossSwell:true})
    for(const speed of ['','0','-1','26','Infinity','bad'])
      assert.deepEqual(oceanSettings(id,new URLSearchParams('windSpeed='+speed)),{})
  }
  for(const id of ['passage','reef','river'])assert.deepEqual(oceanSettings(id,params),{})
})

test('a smaller spectral grid still supplies finite offshore probes',()=>{
  const study=createRuntime(new Scene(),'offshore',true,false,{water:{spectrumSize:128,meshDensity:3}})
  try{
    assert.deepEqual(study.grid,[128,128])
    assert.ok(Number.isFinite(study.elevation(1,2)))
  }finally{study.dispose()}
})
