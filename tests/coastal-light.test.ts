import { testRenderer as renderer, makeTestRenderer, testCamera as camera } from './frame-fixtures'
import { createRuntime } from '../demo/runtime'
import { route } from '../demo/scenery'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Scene, Vector3 } from 'three/webgpu'
import { createOcean } from '../src'
import { SUN } from '../src/waves'

test('the coastal sky tracks the same sun as the boat and water and is released once',()=>{
  const renderer=makeTestRenderer()
  const scene=new Scene()
  for(const style of ['reef','storm','sunset'] as const){
    const ocean=createOcean(scene,{style,volumetricSky:true})
    const {clouds,sky}=ocean
    assert.ok(clouds)
    assert.equal(clouds.mesh,sky)
    assert.equal(scene.children.filter(c=>c.name==='Marine atmosphere').length,1)
    let disposals=0
    sky.geometry.addEventListener('dispose',()=>disposals++)
    sky.material.addEventListener('dispose',()=>disposals++)
    ocean.step(renderer,1/60)
    assert.ok(clouds.sun.value.distanceTo(new Vector3(...SUN[style]).normalize())<1e-8)
    ocean.dispose()
    ocean.dispose()
    assert.equal(disposals,2)
    assert.equal(scene.children.length,0)
    assert.throws(()=>clouds.update(renderer,1),/disposed/)
  }
})

test('analytic sky remains available for compact scenes',()=>{
  const scene=new Scene()
  const ocean=createOcean(scene)
  assert.equal(ocean.clouds,null)
  ocean.dispose()
  assert.equal(scene.children.length,0)
})


test('contact shadow follows the launch at rest and with wake disabled',()=>{
  const scene=new Scene()
  const runtime=createRuntime(scene,'reef',true,true)
  const check=()=>{
    runtime.update(renderer,0,false,1,1)
    const {x,z,vx,vz}=route(runtime.time)
    assert.deepEqual(runtime.ocean!.hulls[0].value.toArray(),[x,z,vx,vz])
  }
  check()
  runtime.step(makeTestRenderer(),1/60,false,1,camera)
  check()
  runtime.dispose()
})
