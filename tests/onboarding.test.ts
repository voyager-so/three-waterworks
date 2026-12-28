import test from 'node:test'
import assert from 'node:assert/strict'
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Scene, Vector3, WebGPURenderer } from 'three/webgpu'
import { createFloat, createOcean, bluewaterPreset, oceanPreset, assertWaterRenderer, initWaterRenderer } from '../src/index.js'
import { floatMask } from '../src/float-mask.js'
import { makeTestRenderer } from './frame-fixtures.js'

test('looks leave tier sizing alone and every call owns its lighting options',()=>{
  const high=oceanPreset('tropical','high'),lake=oceanPreset('lake','high')
  assert.equal(high.meshDensity,lake.meshDensity)
  assert.equal(high.size,lake.size)
  assert.notEqual(lake.swellScale,high.swellScale)
  assert.notEqual(lake.lighting,oceanPreset('lake','high').lighting)
  const styles=['low','medium','high','ultra'] as const
  assert.deepEqual(styles.map(tier=>oceanPreset('storm',tier).size),[65,193,257,385])
  assert.deepEqual(styles.map(tier=>bluewaterPreset('storm',tier).size),[128,128,256,512])
  assert.throws(()=>oceanPreset('bad' as 'lake'),/Unknown water/)
  const scene=new Scene()
  const ocean=createOcean(scene,oceanPreset('lake','low'))
  ocean.splash(0,0,1)
  ocean.step(makeTestRenderer(),1/60)
  ocean.update(makeTestRenderer(),1,{spray:true})
  assert.equal(ocean.spray.parent,null)
  assert.equal(ocean.spray.visible,false)
  assert.equal(ocean.spray.geometry.instanceCount,0)
  ocean.dispose()
})

test('diagnostics distinguish renderer, split Three, initialization and backend failures',async()=>{
  const ready=makeTestRenderer()
  assert.doesNotThrow(()=>assertWaterRenderer(ready))
  assert.equal(await initWaterRenderer(ready),ready)
  assert.throws(()=>assertWaterRenderer({isWebGLRenderer:true}),/WebGPURenderer from three\/webgpu/)
  assert.throws(()=>assertWaterRenderer({isWebGPURenderer:true}),/different Three.js copies/)
  assert.throws(()=>createOcean({isScene:true} as Scene),/same Three.js copy/)
  assert.throws(()=>assertWaterRenderer(Object.assign(Object.create(WebGPURenderer.prototype),{
    hasInitialized:()=>false,backend:{isWebGPUBackend:true},
  })),/uninitialized/)
  assert.throws(()=>assertWaterRenderer(Object.assign(Object.create(WebGPURenderer.prototype),{
    hasInitialized:()=>true,backend:{isWebGLBackend:true},
  })),/Disable forceWebGL/)
})

test('derived pontoons float a transformed mesh and report world-space loads and wake',()=>{
  const parent=new Group(),object=new Group()
  parent.position.set(3,0,4)
  parent.rotation.y=Math.PI/2
  parent.add(object)
  const hull=new Mesh(new BoxGeometry(1,.6,1.4),new MeshBasicMaterial())
  object.add(hull)
  object.position.y=.65
  const body=createFloat(object,{mass:105,mask:true})
  assert.ok(body.mask)
  assert.equal(body.worldPontoons().length,4)
  assert.equal(body.loads(()=>({height:0})).every(load=>load.volume===0),true)
  for(let i=0;i<360;i++)body.step(1/120,()=>({height:0}))
  const position=object.getWorldPosition(new Vector3())
  assert.ok(Math.abs(position.y)<.6)
  assert.ok(body.loads(()=>({height:0})).every(load=>load.force.y>0))
  assert.ok(Math.abs(body.wake().x-3)<1e-6)
  assert.ok(Math.abs(body.wake().z-4)<1e-6)
  let delivered=0
  const initial=object.position.clone()
  for(const load of body.loads(()=>({height:.2}),{velocity:{x:0,y:0,z:4}})){
    assert.ok(load.force.z<0)
    delivered+=load.force.y
  }
  assert.ok(delivered>0)
  assert.deepEqual(object.position,initial)
  hull.geometry.dispose()
  hull.material.dispose()
})

test('explicit pontoons allow an empty group and reject degenerate hull masks',()=>{
  const object=new Group(),pontoons=[{center:new Vector3(),radius:.25}]
  assert.throws(()=>createFloat(object),/Supply pontoon/)
  assert.throws(()=>createFloat(object,{pontoons,mask:[[0,0],[1,1],[1,0],[0,1]]}),/convex/)
  const float=createFloat(object,{pontoons,inertia:new Vector3(1,1,1)})
  assert.throws(()=>float.step(-1,()=>({height:0})),RangeError)
  assert.equal(float.loads(()=>({height:0}))[0].fraction,.5)
})

test('automatic mask follows a tapered hull in model coordinates, excluding the deck',()=>{
  const object=new Group(),geometry=new BoxGeometry(2,1,4)
  const pos=geometry.getAttribute('position')
  for(let i=0;i<pos.count;i++)if(pos.getY(i)<0)pos.setX(i,pos.getX(i)*.5)
  const hull=new Mesh(geometry,new MeshBasicMaterial())
  hull.position.x=.2
  const deck=new Mesh(new BoxGeometry(3,.1,5),hull.material)
  deck.position.y=.6
  object.add(hull,deck)
  object.rotation.y=.4
  createFloat(object,{mask:true})
  const fit=floatMask(object)!
  const inside=(x:number,y:number)=>fit.planes.every(p=>x*p.x<=p.offset+y*p.slope)
  assert.ok(inside(1,.3))
  assert.ok(!inside(1,-.3))
  assert.ok(inside(.79,-.3))
  assert.ok(!inside(1.21,.4))
  geometry.dispose()
  deck.geometry.dispose()
  hull.material.dispose()
})

test('float and ocean diagnostics report the value and constraint',()=>{
  const model=new Group(),pontoons=[{center:new Vector3(),radius:.25}]
  assert.throws(()=>createFloat(model,{pontoons,mass:0}),/mass=0.*> 0/)
  assert.throws(()=>createFloat(model,{pontoons,density:-1}),/density=-1.*> 0/)
  assert.throws(()=>createFloat(model,{pontoons,gravity:NaN}),/gravity=NaN.*>= 0/)
  assert.throws(()=>createOcean(new Scene(),{size:1}),/size=1.*32,1024/)
  assert.throws(()=>createOcean(new Scene(),{swellScale:3}),/swellScale=3.*0,2/)
  assert.throws(()=>createOcean(new Scene(),{style:'sun' as 'sunset'}),/style=sun.*sunset/)
})
