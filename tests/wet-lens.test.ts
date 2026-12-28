import assert from 'node:assert/strict'
import {test} from 'node:test'
import {PerspectiveCamera,Scene,type WebGPURenderer} from 'three/webgpu'
import {createDivePass} from '../src/submerged'
import {lensClock} from '../src/wet-lens'

test('a wet lens requires submersion, drains on exit and clears after three seconds',()=>{
  const lens=lensClock()
  for(const gap of [.34,.01,-.004,.002,.12])assert.equal(lens.track(0,gap),-1)
  assert.equal(lens.track(.25,-.3),-1)
  assert.equal(lens.track(.5,.001),-1)
  assert.equal(lens.track(.75,.03),0)
  assert.equal(lens.track(1,.6),.25)
  assert.equal(lens.track(1,.6),.25)
  assert.equal(lens.track(3.75,.3),3)
  assert.equal(lens.track(4,.3),-1)
})

test('re-entry, seeking, and explicit camera cuts remove stale water history',()=>{
  const lens=lensClock()
  lens.track(0,-1)
  assert.equal(lens.track(.5,1),0)
  assert.equal(lens.track(1,-1),-1)
  assert.equal(lens.track(1.5,1),0)
  assert.equal(lens.track(1.25,1),-1)
  lens.track(2,-1)
  lens.reset()
  assert.equal(lens.track(3,1),-1)
})

test('fixed updates sample only the tracked eye and require no renderer or scene mutation',()=>{
  const renderer={} as WebGPURenderer,scene=new Scene(),camera=new PerspectiveCamera()
  let samples=0
  const level=(x:number,z:number)=>{
    assert.deepEqual([x,z],[4,7])
    samples++
    return .5
  }
  for(const wetLens of [false,true]){
    const post=createDivePass({wetLens,elevation:level})
    post.update(renderer,0,{position:{x:4,y:.4,z:7}})
    post.update(renderer,.1,{position:{x:4,y:.7,z:7}})
    assert.equal(samples,wetLens?2:0)
    post.resetLens()
    assert.equal(scene.children.length,0)
    post.dispose()
    assert.throws(()=>post.update(renderer,1,{position:camera.position}),/disposed/)
    assert.throws(()=>post.resetLens(),/disposed/)
  }
})
