import { testRenderer as renderer } from './frame-fixtures'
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
  assert.equal(scene.children.length,4)
  assert.ok(scene.children.every(child=>child.position.z===3))
  fx.update(12,false,1,1.5)
  const hidden=scene.children.filter(child=>!child.visible)
  assert.equal(hidden.length,2)
  fx.update(0,true,0,.25)
  assert.ok(scene.children.every(child=>child.visible===hidden.includes(child)))
  assert.throws(()=>fx.update(0,true,1,1.51),RangeError)
  assert.throws(()=>fx.update(NaN),RangeError)
  fx.dispose()
  fx.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>fx.update(0),/disposed/)
})

import { createCascade, createInteractionField } from '../src'

test('the cascade drives the actual landing line and leaves the pool independently usable',()=>{
  const scene=new Scene()
  const pool=createInteractionField({size:32})
  const fall=createCascade(scene,{height:19.62,lipZ:-3,speed:2,width:6})
  let impulse:number[]=[]
  const original=pool.setInflow.bind(pool)
  pool.setInflow=(...args)=>{original(...args);impulse=args}
  fall.update(renderer,2,{spray:true,foam:1,discharge:.45})
  fall.drive(pool)
  assert.deepEqual(impulse,[0,1,6,.45])
  fall.drive(pool,{discharge:1.35})
  assert.deepEqual(impulse,[0,1,6,1.35])
  assert.throws(()=>fall.drive(pool,{discharge:1.8}),RangeError)
  fall.dispose()
  assert.equal(scene.children.length,0)
  assert.throws(()=>fall.drive(pool),/disposed/)
  pool.setInflow(0,1,6,0)
  pool.dispose()
})

test('low cascade quality preserves soft underwater plumes with less geometry',()=>{
  function counts(quality:'low'|'high'){
    const scene=new Scene()
    const fall=createCascade(scene,{quality})
    const sizes=scene.children.map(mesh=>{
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
  assert.equal(low.length,8)
  assert.ok(low.every((count,i)=>count>0&&count<high[i]))
  assert.throws(()=>cascadeConfig({quality:'invalid' as 'low'}),RangeError)
})

test('high cascade owns the cellular raft and airborne volume through disposal',()=>{
  for(const quality of ['low','high'] as const){
    const scene=new Scene()
    const effects=createCascadeEffects(scene,{quality})
    const textures=new Set<Texture>()
    for(const object of scene.children){
      assert.ok(object instanceof Mesh)
      object.material.colorNode?.traverse((node:Node)=>{
        if('value' in node&&node.value instanceof Texture)textures.add(node.value)
      })
    }
    assert.equal(textures.size,quality==='high'?2:0)
    let disposed=0
    for(const map of textures)map.addEventListener('dispose',()=>disposed++)
    effects.update(2,false,0)
    assert.equal(disposed,0)
    effects.dispose()
    effects.dispose()
    assert.equal(disposed,textures.size)
  }
})

test('the high plume samples the full depth once in order before the ejected tufts',()=>{
  const scene=new Scene()
  const fx=createCascadeEffects(scene,{quality:'high'})
  const mist=scene.getObjectByName('Cascade • rolling mist') as Mesh
  const seed=mist.geometry.getAttribute('cascadeRandom')
  for(let i=0;i<seed.count;i++){
    assert.equal(seed.getW(i)>0,i<18)
    if(i<18)assert.equal(seed.getX(i),Math.fround((i+.5)/18))
  }
  fx.dispose()
})
