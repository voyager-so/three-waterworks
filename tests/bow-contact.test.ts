import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Mesh, Object3D, Scene } from 'three/webgpu'
import { bowLoad } from '../demo/plating'
import { createBowSpray } from '../demo/bow'
import { createInteractionField } from '../src/interaction'
import { createBluewater } from '../src/spectral/bluewater'

test('cutter contacts use the same near-field spacing and triangle split as the ocean',()=>{
  const scene=new Scene(),sea=createBluewater(scene,{size:128})
  const surface=scene.getObjectByName('Spectral ocean')
  assert.ok(surface instanceof Mesh)
  const g=surface.geometry,p=g.attributes.position
  let checked=0
  for(let i=0;i<g.index.count;i+=6){
    const a=g.index.getX(i)
    const x=p.getX(a),z=p.getZ(a)
    if(Math.max(Math.abs(x),Math.abs(z))>12.875)continue
    const b=g.index.getX(i+1),c=g.index.getX(i+2),d=g.index.getX(i+4)
    assert.equal(b,g.index.getX(i+3))
    assert.equal(c,g.index.getX(i+5))
    assert.deepEqual([p.getX(b),p.getZ(b),p.getX(c),p.getZ(c),p.getX(d),p.getZ(d)],
      [x,z+.125,x+.125,z,x+.125,z+.125])
    checked++
  }
  assert.ok(checked>40000)
  sea.dispose()
})

test('cutter shoulders can borrow a moving or fixed interaction field without taking ownership',()=>{
  for(const moving of [false,true]){
    const scene=new Scene(),pool=createInteractionField({moving,size:257,style:'storm',swellScale:0})
    const sea=createBluewater(scene,{size:128,interaction:pool})
    const root=new Object3D()
    const n=scene.children.length
    let freed=0
    pool.field.addEventListener('dispose',()=>freed++)
    const spray=createBowSpray(scene,root,sea.waves,sea.sky,pool)
    for(const t of [0,.03,.07,1,1,0]){
      root.rotation.y=t
      root.position.set(7*Math.sin(t),.32,8*t)
      spray.update(t,{heading:t,vx:8*Math.sin(t),vz:8*Math.cos(t),impact:.17})
      assert.equal(scene.children.filter(m=>m.name==='Breaking bow shoulder'&&m.visible).length,2)
    }
    spray.dispose()
    assert.equal(scene.children.length,n)
    sea.dispose()
    assert.equal(freed,0)
    pool.dispose()
    assert.equal(freed,1)
  }
})

test('shoulder loads follow the parent pose and fall to zero when lifted',()=>{
  const parent=new Object3D(),boat=new Object3D()
  parent.add(boat)
  const sample=()=>bowLoad(boat,()=>0,1,1,0,.4)
  assert.deepEqual(sample(),[.5,.5])
  parent.rotation.z=Math.PI/6
  assert.deepEqual(sample(),[0,1])
  parent.rotation.z=-Math.PI/6
  assert.deepEqual(sample(),[1,0])
  boat.position.y=1
  assert.deepEqual(sample(),[0,0])
})
