import assert from 'node:assert/strict'
import {test} from 'node:test'
import {Mesh,Scene} from 'three/webgpu'
import {exposedRocks,createCoastalSpray} from '../demo/coastal-spray'
import {createRiviera} from '../demo/riviera'
import {createOcean} from '../src'

test('cliff contacts leave deep water and the harbour channel open',()=>{
  const scene=new Scene()
  const town=createRiviera(scene)
  const {map,coast}=exposedRocks(town.geometry)
  const {data,width,height}=map.image
  assert.ok(data)
  assert.equal(width,height)
  assert.ok(coast.length>100&&coast.length<1200)
  const proximity=(x:number,z:number)=>data[Math.floor((z/256+.5)*width)*width+Math.floor((x/256+.5)*width)]
  for(let i=0;i<coast.length;i+=2){
    const x=coast[i],z=coast[i+1]
    assert.ok(proximity(x,z)>228)
    assert.ok(Math.hypot(x,z)>55)
  }
  for(let i=-37;i<=37;i++)for(let j=-37;j<=37;j++)assert.equal(proximity(i,j),0)
  for(let i=1;i<120;i++)assert.equal(proximity(-.474*i,.881*i),0)
  map.dispose()
  town.dispose()
})

test('wind spray is an independent batch with borrowed water and shore assets',()=>{
  const scene=new Scene(),town=createRiviera(scene)
  const ocean=createOcean(scene,{size:65,lighting:'reef'})
  const {material}=ocean.mesh
  const initial=material.colorNode
  const count=scene.children.length
  const spray=createCoastalSpray(scene,town.geometry,ocean)
  const plume=scene.getObjectByName('Riviera spindrift')
  assert.ok(plume instanceof Mesh)
  assert.notEqual(material.colorNode,initial)
  assert.equal(scene.children.length,count+1)
  assert.ok(plume.geometry.instanceCount<14000)
  assert.equal(plume.material.depthWrite,false)
  spray.update(.75,8,false)
  assert.equal(plume.visible,false)
  spray.update(1,10,true)
  assert.equal(plume.visible,true)
  let releases=0
  for(const item of [plume.material,plume.geometry,town.geometry,material])
    item.addEventListener('dispose',()=>releases++)
  spray.dispose()
  assert.equal(releases,2)
  assert.equal(material.colorNode,initial)
  assert.equal(scene.children.length,count)
  town.dispose()
  ocean.dispose()
})
