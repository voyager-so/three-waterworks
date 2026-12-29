import {test} from 'node:test'
import assert from 'node:assert/strict'
import {BoxGeometry,Mesh,MeshBasicMaterial,Scene,Texture,Vector3,type WebGPURenderer} from 'three/webgpu'
import {createCoast} from '../src'
import {coastField} from '../src/coast/field'

test('coast samples both ends of the beach and starts at still water',()=>{
  for(const quality of ['full','low'] as const){
    const field=coastField((x,z)=>z/16+x/32,{quality})
    const {size,dx,state}=field
    assert.equal(dx*(size-1),64)
    assert.deepEqual(Array.from(state.array.slice(0,4)),[3,0,0,-3])
    assert.deepEqual(Array.from(state.array.slice(-4)),[0,0,0,3])
    assert.throws(()=>field.step({} as WebGPURenderer,-1),RangeError)
    field.dispose();field.dispose()
    assert.throws(()=>field.splash(1,2),/disposed/)
  }
})

test('coast uses the mesh world transform and caps depth offshore',()=>{
  const island=new Mesh(new BoxGeometry(2,4,2),new MeshBasicMaterial())
  island.position.set(-4,-1,2)
  const field=coastField(island)
  const {size,dx,state}=field
  const i=4*(28+34*size)/dx
  assert.equal(state.array[i],0)
  assert.equal(state.array[i+3],1)
  assert.equal(state.array[0],Math.fround(3.2))
  field.dispose()
  island.geometry.dispose();island.material.dispose()
})

test('coast rejects nonfinite terrain and excessive forcing',()=>{
  assert.throws(()=>coastField(()=>NaN),RangeError)
  assert.throws(()=>coastField(()=>0,{swellScale:2}),RangeError)
})

test('public coast owns its draws, shares lighting and steps in fixed pairs',async()=>{
  const scene=new Scene(),direction=new Vector3(0,3,4)
  const coast=createCoast(scene,()=>-2,{quality:'low',lighting:{sun:{direction}}})
  assert.deepEqual(scene.children,[coast.mesh,coast.spray])
  assert.deepEqual(direction.toArray(),[0,3,4])
  assert.ok(coast.sun.value.distanceTo(new Vector3(0,.6,.8))<1e-6)
  const renderer={hasInitialized:()=>true,compute(){}} as unknown as WebGPURenderer
  coast.step(renderer,1/120)
  assert.equal(coast.time,0)
  coast.step(renderer,1/120)
  assert.equal(coast.time,1/60)
  coast.step(renderer,1)
  assert.equal(coast.time,4/60)
  coast.update(renderer,12,{spray:false,foam:.8})
  assert.equal(coast.time,4/60)
  assert.equal(coast.spray.visible,false)
  assert.equal(coast.foam.value,.8)
  await assert.rejects(coast.sample(renderer,Array(65).fill({x:0,z:0})),/capacity/)
  assert.throws(()=>coast.step({...renderer} as WebGPURenderer,0),/same initialized/)
  coast.dispose();coast.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>coast.step(renderer,0),/disposed/)
})

test('larger coast preserves resolution, world coordinates and borrowed wave ownership',()=>{
  const terrain=(x:number,z:number)=>z/24+x/48
  for(const span of [NaN,32,64.5,193])assert.throws(()=>coastField(terrain,{span}),/span/)
  const owner=coastField(terrain,{quality:'low',spectrum:{size:128}})
  const waves=owner.waves!
  const field=coastField(terrain,{quality:'low',span:96,spectrum:waves})
  assert.equal(field.size,289)
  assert.equal(field.dx,1/3)
  assert.equal(field.state.array[3],-3)
  assert.equal(field.state.array.at(-1),3)
  assert.equal(field.waves,waves)
  const renderer={hasInitialized:()=>true,compute(){}} as unknown as WebGPURenderer
  field.step(renderer,1/60)
  field.dispose()
  waves.update(renderer,2)
  owner.dispose()
  assert.throws(()=>waves.update(renderer,3),/disposed/)
})

test('the original two-argument coast setup still accepts terrain and swell',()=>{
  const scene=new Scene()
  const coast=createCoast(scene,{terrain:()=>-1,swell:0})
  assert.equal(coast.span,64)
  assert.ok(scene.getObjectByName('Coastal rollers'))
  coast.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>createCoast(scene,{terrain:()=>-1,swell:2}),/sea state/)
})

test('coast carries patches on fixed ticks with a tiered density target',()=>{
  let steps=0
  const renderer={hasInitialized:()=>true,compute(pass:{name:string}){
    if(pass.name==='Carry surface foam')steps++
  }} as unknown as WebGPURenderer
  for(const quality of ['low','medium','high','ultra','full'] as const){
    const coast=createCoast(new Scene(),()=>-1,{quality})
    const widths=new Set<number>()
    coast.mesh.material.colorNode!.traverse(node=>{
      if('value' in node&&node.value instanceof Texture&&node.value.renderTarget)
        widths.add(node.value.renderTarget.width)
    })
    const size={low:0,medium:1536,high:1920,ultra:4096,full:1920}[quality]
    assert.deepEqual([...widths],size?[size]:[])
    steps=0
    for(const frame of [24,48]){
      for(let i=0;i<8;i++)coast.step(renderer,.05)
      assert.equal(coast.time,frame/60)
      assert.equal(steps,size?frame:0)
    }
    coast.dispose()
  }
})

test('natural bay lighting is opt-in and does not change sun direction',async()=>{
  const {bayLighting}=await import('../demo/bay')
  const original=bayLighting(new URLSearchParams())
  assert.deepEqual(bayLighting(new URLSearchParams('look=other')),original)
  assert.deepEqual(Object.keys(original),['sun'])
  const natural=bayLighting(new URLSearchParams('look=natural'))
  assert.deepEqual(natural.sun.direction,original.sun.direction)
  assert.ok(natural.scattering&&natural.scattering.b>natural.scattering.r)
  assert.ok(natural.absorption&&natural.absorption.r>natural.absorption.b)
  assert.ok(natural.sun.intensity&&natural.sun.intensity<1)
})

test('coast wind follows the sea state unless locally overridden',()=>{
  const terrain=()=>-2
  const spectrum={windSpeed:9,size:128} as const
  for(const windSpeed of [-1,NaN,Infinity])
    assert.throws(()=>coastField(terrain,{windSpeed}),RangeError)
  for(const [options,expected] of [[{},7.5],[{spectrum},9],[{spectrum,windSpeed:0},0]] as const){
    const field=coastField(terrain,options)
    assert.equal(field.windSpeed,expected)
    field.dispose()
  }
})

test('foam tiles retain separate void, grain and relief channels across coast lifetimes',async()=>{
  const {foamStructure}=await import('../src/detail/foam-structure')
  const first=foamStructure(),second=foamStructure()
  assert.notEqual(first,second)
  first.dispose()
  assert.equal(second.generateMipmaps,true)
  const {data,width,height}=second.image
  assert.ok(data)
  const dark=[0,0,0,0],light=[0,0,0,0]
  for(let i=0;i<data.length;i++){
    if(data[i]<64)dark[i%4]++
    if(data[i]>192)light[i%4]++
  }
  for(const area of [...dark,...light])assert.ok(area>width*height*.01)
  second.dispose()
})

test('suspended sand uses mg/L and attenuates each metre of travel',async()=>{
  const {sandExtinction}=await import('../src/coast/shade')
  assert.equal(sandExtinction(0),0)
  const clear=sandExtinction(10),broken=sandExtinction(300)
  assert.ok(Math.abs(clear-.056604)<1e-6)
  assert.ok(Math.abs(broken-30*clear)<1e-10)
  assert.ok(Math.exp(-2*broken*.01)>.96)
  assert.ok(Math.exp(-2*broken)<.04)
})

test('swash keeps a coarse and a fine network together with darker pores and raised rims',async()=>{
  const {swashTexture}=await import('../src/coast/swash')
  const a=swashTexture(),b=swashTexture()
  try{
    assert.notEqual(a,b)
    assert.equal(a.image.data,b.image.data)
    assert.ok(a.generateMipmaps)
    const {width,height,data}=a.image
    assert.ok(data)
    const dark=[0,0,0,0],bright=[0,0,0,0],variation=[0,0]
    for(let i=0;i<data.length;i++){
      if(data[i]<64)dark[i%4]++
      if(data[i]>192)bright[i%4]++
      if(i%4<2&&i>=4)variation[i%4]+=Math.abs(data[i]-data[i-4])
    }
    for(const count of [...dark,...bright])assert.ok(count>width*height*.08)
    assert.ok(variation[1]>3*variation[0])
  }finally{a.dispose();b.dispose()}
})
