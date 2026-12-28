import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Scene,type Mesh,type MeshBasicNodeMaterial,type PlaneGeometry} from 'three/webgpu'
import {createBluewater,createOcean} from '../src/index.js'

function inspect(water:Mesh<PlaneGeometry,MeshBasicNodeMaterial>,density:number,span:number,
    dense:number,extent:number,scales:number[]){
  const {geometry,material}=water
  const p=geometry.attributes.position,index=geometry.index!
  const segments=span*density,n=segments+1,centre=segments/2
  assert.equal(p.count,n*n)
  assert.equal(index.count,6*segments*segments)
  assert.ok(index.array instanceof (p.count>65535?Uint32Array:Uint16Array))
  let high=0
  for(let j=0;j<index.count;j++)high=Math.max(high,index.getX(j))
  assert.equal(high,p.count-1)
  for(let j=0;j<n;j++){
    const x=p.getX(j),z=p.getZ(j*n)
    assert.equal(x,z)
    if(j)assert.ok(x>p.getX(j-1))
    if(Math.abs(j-centre)<=dense*density)assert.ok(Math.abs(x-(j-centre)/density)<2e-6)
    else assert.ok(Math.abs(x)>dense)
  }
  assert.equal(p.getX(0),-extent)
  assert.equal(p.getX(segments),extent)
  const mirrors=new Set<{resolutionScale:number}>()
  material.colorNode!.traverse(node=>{
    const {reflector}=node as {reflector?:{resolutionScale:number}}
    if(reflector?.resolutionScale)mirrors.add(reflector)
  })
  assert.deepEqual(Array.from(mirrors,m=>m.resolutionScale),scales)
}

test('coastal grid density leaves solver and extent fixed, applies to both mirror passes',()=>{
  for(const meshDensity of [undefined,2,3]){
    const scene=new Scene()
    const reflectionScale=meshDensity===2?.25:undefined
    const ocean=createOcean(scene,{size:33,meshDensity,reflectionScale,reflections:true,
      underwater:true,internalReflections:true})
    try{
      assert.equal(ocean.simulation.field.count,33**2)
      inspect(ocean.mesh,meshDensity??4,96,32,560,[reflectionScale??.5,reflectionScale??.5])
    }finally{ocean.dispose()}
    assert.equal(scene.children.length,0)
  }
})

test('spectral mesh and mirror budgets are independent from FFT resolution',()=>{
  for(const meshDensity of [undefined,3,4]){
    const scene=new Scene()
    const reflectionScale=meshDensity===3?.375:undefined
    const sea=createBluewater(scene,{size:128,meshDensity,reflectionScale,reflections:true})
    try{
      for(const band of sea.waves.bands)assert.equal(band.size,128)
      inspect(sea.mesh,meshDensity??8,64,13,707,[reflectionScale??.5])
    }finally{sea.dispose()}
    assert.equal(scene.children.length,0)
  }
})

test('reject invalid settings without installing scene objects',()=>{
  const scene=new Scene()
  for(const bad of [{meshDensity:.5},{meshDensity:1.5},{meshDensity:13},{meshDensity:Infinity},
      {reflectionScale:NaN},{reflectionScale:0},{reflectionScale:.124},{reflectionScale:1.01}]){
    assert.throws(()=>createOcean(scene,{...bad,size:32}),RangeError)
    assert.throws(()=>createBluewater(scene,bad),RangeError)
    assert.equal(scene.children.length,0)
  }
})
