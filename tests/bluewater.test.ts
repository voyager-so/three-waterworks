import { makeTestRenderer } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene } from 'three/webgpu'
import { createBluewater, createInteractionField } from '../src'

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
