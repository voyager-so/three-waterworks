import { testCamera as camera } from './frame-fixtures'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Scene, StorageBufferAttribute, type WebGPURenderer } from 'three/webgpu'
import { vec3 } from 'three/tsl'
import { createBasinField,createBasinSurface } from '../src'
import { createBath } from '../demo/bath'

test('basin field and grid share row-major world XZ coordinates',()=>{
  const grid=createBasinField({width:3,depth:7,rows:16,columns:8})
  const host=new Scene()
  const water=createBasinSurface(grid,{bedDepth:1,receiver:()=>vec3(.5)})
  host.add(water.mesh)
  const p=water.mesh.geometry.attributes.position
  for(let z=0;z<grid.rows;z++)for(let x=0;x<grid.columns;x++){
    const i=z*grid.columns+x
    assert.ok(Math.abs(p.getX(i)-(-1.5+x*3/7))<1e-6)
    assert.ok(Math.abs(p.getZ(i)-(-3.5+z*7/15))<1e-6)
  }
  let released=0
  for(const asset of [water.mesh.geometry,water.mesh.material])asset.addEventListener('dispose',()=>released++)
  water.dispose()
  water.dispose()
  assert.equal(released,2)
  assert.equal(host.children.length,0)
  grid.splash(0,0)
  grid.dispose()
})

test('reject malformed receiving volumes and sun directions',()=>{
  const grid={field:new StorageBufferAttribute(16,4),width:1,depth:1,columns:4,rows:4}
  const optics={bedDepth:1,receiver:()=>vec3(.54)}
  assert.throws(()=>createBasinSurface({...grid,columns:5},optics),RangeError)
  assert.throws(()=>createBasinSurface(grid,{...optics,sun:[.3,0,1]}),RangeError)
  assert.throws(()=>createBasinSurface(grid,{...optics,bedDepth:0}),RangeError)
  grid.field.dispose()
})

test('repeated paused renders keep the irradiance map and gallery disposal clears the scene',()=>{
  let groups=0
  const renderer={compute(){groups++}} as unknown as WebGPURenderer
  const scene=new Scene()
  const study=createBath(scene,true)
  study.prepare!(renderer,camera,true)
  study.prepare!(renderer,camera,true)
  assert.equal(groups,1)
  study.splash(0,0,1.2)
  study.step(renderer,1/60,true,1,camera)
  const count=groups
  study.prepare!(renderer,camera,true)
  study.update(renderer,0,true,1,1)
  assert.equal(groups,count+1)
  study.dispose()
  assert.equal(scene.children.length,0)
})
