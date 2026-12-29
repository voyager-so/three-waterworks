import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PerspectiveCamera, Scene, StorageBufferAttribute, Vector2, WebGPURenderer, WGSLNodeBuilder, type ComputeNode, type Mesh,
} from 'three/webgpu'
import {createSpindrift} from '../src/spindrift.js'
import {createRiverSurface} from '../src/river-surface.js'
import {createStormWeather,offshoreRing} from '../demo/beacon-weather.js'
import {headland} from '../demo/beacon-bed.js'

test('front history swaps after a successful dispatch and leaves the solver buffers alone',()=>{
  const state=new StorageBufferAttribute(33,4),foam=new StorageBufferAttribute(33,4)
  const options={width:3,height:11,dx:.2}
  const calls:ComputeNode[]=[]
  const renderer={hasInitialized:()=>true,compute:(pass:ComputeNode)=>calls.push(pass)} as unknown as WebGPURenderer
  assert.throws(()=>createSpindrift({state,foam},{...options,width:2}),RangeError)
  assert.throws(()=>createSpindrift({state,foam},{...options,drift:new Vector2(0,Infinity)}),RangeError)
  const caps=createSpindrift({state,foam},options)
  const a=caps.field
  assert.equal(a.array.byteLength,33*8)
  assert.ok(a.array.every(v=>v===0))
  assert.throws(()=>caps.step({...renderer,compute:()=>{throw Error('device')}} as unknown as WebGPURenderer,0),/device/)
  assert.equal(caps.field,a)
  caps.step(renderer,0)
  const b=caps.field
  assert.notEqual(b,a)
  caps.step(renderer,0)
  assert.equal(caps.field,b)
  caps.step(renderer,1/60)
  assert.equal(caps.field,a)
  caps.step(renderer,1/60)
  assert.equal(caps.field,b)
  assert.equal(calls.length,3)
  assert.ok(calls[0]===calls[2]&&calls[1]!==calls[0])
  assert.ok(calls.every(c=>c.count===33))
  assert.throws(()=>caps.step({...renderer} as WebGPURenderer,1/60),/another renderer/)
  for(const dt of [NaN,-1,Infinity,.051])assert.throws(()=>caps.step(renderer,dt),RangeError)
  assert.throws(()=>caps.update(renderer,0,{foam:-1}),RangeError)
  assert.throws(()=>caps.update(renderer,NaN),RangeError)
  let own=0,borrowed=0
  for(const resource of [a,b,calls[0],calls[1]])resource.addEventListener('dispose',()=>own++)
  for(const resource of [state,foam])resource.addEventListener('dispose',()=>borrowed++)
  caps.dispose()
  caps.dispose()
  assert.equal(own,4)
  assert.equal(borrowed,0)
  assert.throws(()=>caps.step(renderer,1/60),/disposed/)
  state.dispose();foam.dispose()
})

for(const high of [false,true])test(`solver and outer swell share one foam pattern before blending at the boundary (high=${high})`,()=>{
  const scene=new Scene()
  const renderer=new WebGPURenderer({canvas:{width:640,height:360} as HTMLCanvasElement})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const cells=headland.width*headland.height
  const state=new StorageBufferAttribute(cells,4),foam=new StorageBufferAttribute(cells,4),wet=new StorageBufferAttribute(cells,1)
  const sky=createStormWeather(scene,state,wet,high)
  const caps=createSpindrift({state,foam},{...headland,sunAt:sky.sunAt})
  const surface=createRiverSurface(scene,{state,foam},{...headland,lighting:sky.lighting,shade:(p,c)=>sky.shade(p,caps.shade(p,c))})
  for(const name of ['River rapids','Outer swell']){
    const builder=new WGSLNodeBuilder(scene.getObjectByName(name) as Mesh,renderer) as WGSLNodeBuilder&{
      build():void; fragmentShader:string; vertexShader:string
    }
    builder.scene=scene;builder.camera=new PerspectiveCamera()
    builder.build()
    if(name==='Outer swell')assert.equal(builder.vertexShader.includes('fn outerSea'),high)
    const shader=builder.fragmentShader
    assert.equal(shader.match(/fn sprayLace/g)?.length,1)
    assert.equal(shader.includes('fn spindriftSurface'),name==='River rapids')
    assert.equal(shader.includes('fn galeTransition'),name==='River rapids')
    assert.ok(shader.includes('fn galeWater'))
  }
  surface.dispose();caps.dispose();sky.dispose()
  assert.equal(scene.children.length,0)
  for(const resource of [state,foam,wet])resource.dispose()
})

test('adjacent horizon strips agree on position and source cell at every corner, including transition rows',()=>{
  const ring=offshoreRing()
  const {position,sourceCell}=ring.attributes
  const {width}=headland
  const rows=position.count/(width*4)
  assert.ok(Number.isInteger(rows)&&rows>1)
  for(let side=0;side<4;side++){
    for(let j=0;j<rows;j++){
      const last=(side*rows+j)*width+width-1
      const first=(((side+1)%4)*rows+j)*width
      assert.equal(sourceCell.getX(last),sourceCell.getX(first))
      assert.equal(position.getX(last),position.getX(first))
      assert.equal(position.getZ(last),position.getZ(first))
    }
  }
  ring.dispose()
})
