import assert from 'node:assert/strict'
import test from 'node:test'
import {networkTime} from '../demo/load-timing'

import {studies} from '../demo/catalog'
import {loadRuntime,assemble} from '../demo/load-runtime'
import {constructors} from '../demo/runtime'
import {Scene} from 'three/webgpu'

test('startup request time excludes gaps and counts parallel downloads once',()=>{
  assert.equal(networkTime([]),0)
  assert.equal(networkTime([
    {startTime:50,responseEnd:70},
    {startTime:10,responseEnd:30},
    {startTime:22,responseEnd:24},
    {startTime:20,responseEnd:40},
  ]),50)
})

test('the lazy module supplies the same constructor and arguments as manual playback at each tier',async()=>{
  const scene=new Scene()
  // Record dispatch without allocating a solver or loading scene assets.
  function trace(module:Partial<typeof constructors>){
    return Object.fromEntries(Object.keys(module).map(name=>[name,(...args:unknown[])=>({name,args})]))
  }
  for(const {id} of studies)for(const high of [true,false]){
    const loaded=await loadRuntime(id,high)
    const setup={highQuality:high,spacing:high?undefined:.22}
    const run=(module:Partial<typeof constructors>)=>assemble(trace(module),scene,id,high,high,setup)
    assert.deepEqual(run(loaded),run(constructors),id)
  }
})
