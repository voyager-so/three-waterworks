import { testRenderer as renderer } from './frame-fixtures'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  Color, CubeTexture, DirectionalLight, FogExp2, Group, NodeFrame, Scene,
  StorageBufferAttribute, Texture, Vector3, type WebGPURenderer,
} from 'three/webgpu'
import { vec3 } from 'three/tsl'
import {
  createBasinSurface, createBluewater, createCascade, createContactMap, createFeeder, createOcean,
  createParticleCaustics, createParticleRenderer, createRiverSurface, createSurf, type WaterLightingOptions,
} from '../src'
import { bindLighting, environment } from '../src/lighting'

test('sky suppression leaves the application background, fog, light and textures alone',()=>{
  const scene=new Scene(),map=new Texture(),sun=new DirectionalLight()
  scene.add(sun)
  const fog=scene.fog=new FogExp2(0x123456,.01)
  const background=scene.background=new Color(.1,.2,.3)
  scene.environment=map
  let disposed=0
  map.addEventListener('dispose',()=>disposed++)
  const lighting={sun}
  const coast=createOcean(scene,{sky:false,lighting,volumetricSky:true,meshDensity:1})
  const ocean=createBluewater(scene,{sky:false,lighting,size:128,meshDensity:1})
  assert.equal(coast.sky.parent,null)
  assert.equal(ocean.sky.mesh.parent,null)
  assert.equal(scene.children.some(m=>m.name==='Marine atmosphere'),false)
  assert.equal(coast.mesh.material.fog,true)
  assert.equal(ocean.mesh.material.fog,true)
  assert.equal(coast.clouds!.sun,ocean.sky.sun)
  assert.equal(coast.clouds!.sunColor,ocean.sky.sunColor)
  coast.dispose()
  ocean.sky.update(renderer,1,{style:'sunset'})
  ocean.dispose()
  assert.deepEqual(scene.children,[sun])
  assert.equal(scene.fog,fog)
  assert.equal(scene.environment,map)
  assert.equal(scene.background,background)
  assert.equal(disposed,0)
  map.dispose()
})

test('directional light and target follow independent parents without modifying the source',()=>{
  const sun=new DirectionalLight(0xffffff,2),a=new Group(),b=new Group()
  a.add(sun)
  b.add(sun.target)
  a.position.set(3,3,5)
  b.position.set(3,0,2)
  const lighting={sun}
  const nodes=bindLighting(lighting)!
  assert.equal(nodes,bindLighting(lighting))
  assert.ok(nodes.sun!.value.distanceTo(new Vector3(0,4,3).normalize())<1e-9)
  b.position.set(0,4,5)
  sun.color.setRGB(.1,.3,.8)
  sun.intensity=.5
  const frame=new NodeFrame()
  nodes.sun!.update(frame)
  nodes.key!.update(frame)
  assert.deepEqual(nodes.sun!.value.toArray(),[1,0,0])
  assert.deepEqual(nodes.key!.value.toArray(),[.05,.15,.4])
  assert.deepEqual(sun.color.toArray(),[.1,.3,.8])
  assert.deepEqual(sun.position.toArray(),[0,1,0])
})

test('water and sky track live values without replacing the graph or material',()=>{
  const scene=new Scene()
  const sun={direction:new Vector3(-2,2,0),intensity:1,color:new Color(1,.5,.3)}
  const lighting={sun,foam:.5,roughness:.1,deepColor:new Color(),absorption:new Color(),scattering:new Color()}
  const ocean=createBluewater(scene,{lighting,size:128,meshDensity:1})
  const live=bindLighting(lighting)!
  const graph=ocean.mesh.material.colorNode,version=ocean.mesh.material.version
  const frame=new NodeFrame()
  sun.direction.set(0,-3,4)
  sun.intensity=0
  lighting.foam=0
  lighting.roughness=.35
  lighting.deepColor.setRGB(.1,.2,.3)
  ocean.sky.update(renderer,2,{style:'day'})
  for(const u of [live.sun!,live.key!,live.foam,live.roughness])u.update(frame)
  assert.ok(ocean.sky.sun.value.distanceTo(new Vector3(0,-.6,.8))<1e-9)
  assert.deepEqual(sun.direction.toArray(),[0,-3,4])
  assert.deepEqual(ocean.sky.sunColor.value.toArray(),[0,0,0])
  assert.equal(live.foam.value,0)
  assert.equal(live.roughness.value,.35)
  assert.equal(live.deep!.value,lighting.deepColor)
  assert.equal(live.scatter!.value,lighting.scattering)
  assert.equal(live.absorption!.value,lighting.absorption)
  assert.equal(ocean.mesh.material.colorNode,graph)
  assert.equal(ocean.mesh.material.version,version)
  ocean.dispose()
})

test('explicit environment wins over scene maps and reaches the interface from both sides',()=>{
  const scene=new Scene()
  const cube=scene.environment=new CubeTexture()
  const pmrem=new CubeTexture()
  pmrem.isPMREMTexture=true
  for(const map of [cube,pmrem,new Texture()]){
    const sample=environment({environment:map},scene)!
    assert.ok(sample(vec3(0,1,0)).isNode)
    map.dispose()
  }
  let calls=0
  const lighting:WaterLightingOptions={environment:ray=>{calls++;return ray.abs()}}
  const ocean=createOcean(scene,{sky:false,underwater:true,lighting,meshDensity:1})
  assert.equal(calls,3)
  ocean.dispose()
  const data=new StorageBufferAttribute(16,4)
  const foam=new StorageBufferAttribute(16,4)
  const opts={lighting,width:4,height:4,reflections:false}
  const systems=[
    ()=>createBasinSurface({width:4,depth:4,field:data,columns:4,rows:4},{...opts,receiver:()=>vec3(1),bedDepth:2}),
    ()=>createRiverSurface(scene,{state:data,foam},opts),
    ()=>createSurf(scene,opts),
    ()=>createCascade(scene,opts),
    ()=>createFeeder(scene,opts),
    ()=>createParticleRenderer(data,opts),
  ]
  for(const make of systems){
    const before:number=calls
    const system=make()
    assert.ok(calls>before)
    system.dispose()
    assert.equal(scene.children.length,0)
  }
  data.dispose()
  foam.dispose()
})

test('invalid live lighting is rejected before a nonfinite direction or weight reaches WGSL',()=>{
  for(const lighting of [{foam:-1},{roughness:1.1},{roughness:NaN},
    {sun:{direction:new Vector3()}},{sun:{direction:new Vector3(1,0,0),intensity:Infinity}}]){
    assert.throws(()=>bindLighting(lighting),RangeError)
  }
  const source={direction:new Vector3(1,1,1)}
  const live=bindLighting({sun:source})!
  source.direction.setScalar(0)
  assert.throws(()=>live.sun!.update(new NodeFrame()),RangeError)
})

test('caustics and projected contacts accept the same vertical sun and follow it below the horizon',()=>{
  const lighting={sun:{direction:new Vector3(0,2,0)}}
  const contacts=createContactMap()
  assert.ok(contacts.shade(vec3(1),{lighting}).isNode)
  assert.throws(()=>contacts.shade(vec3(1),{lighting:{}}),/shared sun/)
  const data=new StorageBufferAttribute(8,4)
  const projector=createParticleCaustics(data,{lighting,spacing:.2,min:[-1,0,-1],max:[1,2,1]})
  let calls=0
  const renderer={hasInitialized:()=>true,compute(){calls++}} as unknown as WebGPURenderer
  projector.update(renderer,0)
  assert.equal(calls,1)
  lighting.sun.direction.y=-2
  projector.update(renderer,0)
  assert.equal(calls,1)
  projector.update(renderer,0,{direction:new Vector3(0,1,0)})
  assert.equal(calls,2)
  assert.equal(lighting.sun.direction.y,-2)
  projector.dispose()
  contacts.dispose()
  data.dispose()
})
