import { makeTestRenderer, testRenderer as renderer } from './frame-fixtures'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Scene, Texture, type Node } from 'three/webgpu'
import { cascadeConfig, impactZ } from '../src/cascade-config'
import { createCascadeEffects } from '../src/cascade-effects'

test('discharge changes coverage without shifting the ballistic impact point',()=>{
  assert.ok(Math.abs(impactZ(cascadeConfig()))<.02)
  for(const flow of [.25,1,1.5]){
    const config=cascadeConfig({height:19.62,lipZ:-3,speed:2,discharge:flow})
    assert.equal(impactZ(config),1)
  }
  for(const invalid of [{height:0},{speed:-1},{width:NaN},{lipZ:Infinity},{discharge:.249},{discharge:1.51}]){
    assert.throws(()=>cascadeConfig(invalid),RangeError)
  }
})

test('cascade emitters seek, toggle independently and dispose cleanly',()=>{
  const scene=new Scene()
  const fx=createCascadeEffects(scene,{speed:0,lipZ:3})
  assert.equal(scene.children.length,3)
  const spray=scene.getObjectByName('Cascade • plunge spray')
  assert.ok(spray instanceof Mesh)
  assert.ok(scene.children.every(child=>child===spray||child.position.z===3))
  assert.equal(spray.material.depthWrite,false)
  assert.equal(spray.material.depthTest,false)
  fx.update(12,false,1,1.5)
  const hidden=scene.children.filter(child=>!child.visible)
  assert.deepEqual(hidden,[spray])
  fx.update(0,true,0,.25)
  assert.ok(scene.children.every(child=>child.visible===(child===spray)))
  assert.throws(()=>fx.update(0,true,1,1.51),RangeError)
  assert.throws(()=>fx.update(NaN),RangeError)
  fx.dispose()
  fx.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>fx.update(0),/disposed/)
})

import { createCascade, createInteractionField } from '../src'
import { landingMap, history } from '../src/cascade-landing'
import { bins, hz, launchRow } from '../src/cascade-launch'
import { packetInflows } from '../src/interaction'

test('the cascade drives the actual landing line and leaves the pool independently usable',()=>{
  const scene=new Scene()
  const pool=createInteractionField({size:32})
  const fall=createCascade(scene,{height:19.62,lipZ:-3,speed:2,width:6})
  const calls:string[][]=[]
  const gpu=makeTestRenderer(passes=>{if(Array.isArray(passes))calls.push(passes.map(p=>p.name))})
  fall.update(renderer,2,{spray:true,foam:1,discharge:.45})
  fall.drive(pool)
  assert.equal(fall.impactZ,1)
  const source=packetInflows.get(pool)
  assert.ok(source)
  pool.step(gpu,1/30)
  const tick=[['Land cascade packets','Deposit cascade volume and momentum','Carry aerated water from the plunge','Store cascade air'],
    ['Water momentum','Water continuity']]
  assert.deepEqual(calls,[...tick,...tick])
  fall.drive(pool,{discharge:1.35})
  assert.equal(packetInflows.get(pool),source)
  pool.setInflow(0,1,6,0)
  assert.equal(packetInflows.has(pool),false)
  fall.drive(pool)
  assert.throws(()=>fall.drive(pool,{discharge:1.8}),RangeError)
  fall.dispose()
  assert.equal(packetInflows.has(pool),false)
  assert.equal(scene.children.length,0)
  assert.throws(()=>fall.drive(pool),/disposed/)
  pool.setInflow(0,1,6,0)
  pool.dispose()
})

test('subdividing the pool timestep does not double the incident volume',()=>{
  const fall=createCascade(new Scene())
  const pool=createInteractionField({size:801})
  const calls:string[]=[]
  const gpu=makeTestRenderer(passes=>{if(Array.isArray(passes))calls.push(passes[0].name)})
  fall.drive(pool)
  pool.step(gpu,1/120)
  assert.deepEqual(calls,['Water momentum'])
  pool.step(gpu,1/120)
  assert.deepEqual(calls,['Water momentum','Land cascade packets','Water momentum'])
  fall.dispose()
  pool.dispose()
})

test('low cascade quality preserves soft underwater plumes with less geometry',()=>{
  function counts(quality:'low'|'high'){
    const scene=new Scene()
    const fall=createCascade(scene,{quality})
    // The composite always draws a single quad. Its offscreen source
    // has a separate particle budget checked below.
    const sizes=scene.children.filter(mesh=>mesh.name!=='Cascade • plunge spray').map(mesh=>{
      assert.ok(mesh instanceof Mesh)
      if(mesh.name==='Cascade • submerged bubbles'){
        assert.ok(mesh.material.transparent)
        assert.equal(mesh.material.depthWrite,false)
        assert.equal(mesh.material.alphaTest,0)
        assert.ok(mesh.renderOrder< -1000)
      }
      return mesh.geometry.instanceCount??mesh.geometry.attributes.position.count
    })
    fall.dispose()
    return sizes
  }
  const high=counts('high'),low=counts('low')
  assert.equal(low.length,4)
  assert.ok(low.every((count,i)=>count>0&&count<high[i]))
  assert.throws(()=>cascadeConfig({quality:'invalid' as 'low'}),RangeError)
})

test('the cascade releases its foam tile, spray field and noise through disposal',()=>{
  for(const quality of ['low','high'] as const){
    const scene=new Scene()
    const effects=createCascadeEffects(scene,{quality})
    const textures=new Set<Texture>()
    for(const object of [...scene.children,effects.source]){
      assert.ok(object instanceof Mesh)
      const node=object===effects.source?object.material.fragmentNode:object.material.colorNode
      node?.traverse((node:Node)=>{
        if('value' in node&&node.value instanceof Texture)textures.add(node.value)
      })
    }
    assert.equal([...textures].filter(t=>'isData3DTexture' in t).length,1)
    assert.equal([...textures].filter(t=>'isDataTexture' in t).length,quality==='high'?1:0)
    assert.ok([...textures].some(t=>t.isRenderTargetTexture))
    let disposed=0
    // The composite borrows viewport depth. The offscreen target owns
    // its colour attachment, while the emitter owns both data textures.
    const owned=[...textures].filter(t=>!('isDepthTexture' in t))
    for(const map of owned){
      if(map.renderTarget)map.renderTarget.addEventListener('dispose',()=>disposed++)
      else map.addEventListener('dispose',()=>disposed++)
    }
    effects.update(2,false,0)
    assert.equal(disposed,0)
    effects.dispose()
    effects.dispose()
    assert.equal(disposed,owned.length)
  }
})

test('one optical field resolves short arcs and longer mist within the particle budget',()=>{
  for(const quality of ['low','high'] as const){
    const scene=new Scene()
    const fx=createCascadeEffects(scene,{quality})
    const {source}=fx
    assert.notEqual(source.parent,scene)
    assert.equal(source.parent?.children.length,1)
    assert.equal(source.geometry.index!.count,6)
    const drops=quality==='low'?92:352
    const mist=quality==='low'?3:5
    assert.equal(source.geometry.instanceCount,72*drops+history*mist)
    assert.ok(source.geometry.instanceCount<=(quality==='low'?96*72+history*2:384*72+history*2))
    let releases=0
    source.geometry.addEventListener('dispose',()=>releases++)
    fx.dispose()
    fx.dispose()
    assert.equal(source.parent,null)
    assert.equal(releases,1)
  }
})

test('seeking reconstructs each incoming volume and momentum from its original bin and tick',()=>{
  const config=cascadeConfig({width:6,height:19.62,speed:2,lipZ:-3})
  const map=landingMap(config)
  const row=new Float32Array(bins*8)
  map.prime(5.5,.45)
  const first=map.hits.array.slice()
  const foam=map.air.array.slice()
  map.prime(9,1.5)
  map.prime(5.5,.45)
  assert.deepEqual(map.hits.array,first)
  assert.deepEqual(map.air.array,foam)
  for(let tick=130;tick<180;tick++){
    launchRow(row,0,tick,config,.45)
    let volume=0
    for(let i=0;i<bins;i++){
      const k=8*i,j=8*((tick+120)%history*bins+i)
      const age=first[j+3]-tick/hz
      const x=config.width*(i/(bins-1)-.5)+row[k]*age
      const y=config.height+row[k+4]+age*(row[k+1]-4.905*age)
      const z=config.lipZ+row[k+2]*age
      assert.ok(Math.abs(first[j]-x)<1e-5&&Math.abs(y)<1e-5&&Math.abs(first[j+2]+1-z)<1e-5)
      assert.equal(first[j+4],row[k])
      assert.ok(Math.abs(first[j+5]-(9.81*age-row[k+1]))<1e-5)
      assert.equal(first[j+6],row[k+2])
      assert.equal(first[j+7],row[k+3])
      volume+=first[j+7]
    }
    assert.ok(Math.abs(volume/bins-.45)<1e-6)
  }
  map.dispose()
})
