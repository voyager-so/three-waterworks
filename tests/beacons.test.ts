import { testRenderer as renderer } from './frame-fixtures'
import test from 'node:test'
import assert from 'node:assert/strict'
import { InstancedMesh, Matrix4, Mesh, Scene, Vector3 } from 'three/webgpu'
import { makeOceanSky } from '../src/spectral/sky'
import { createBeacons } from '../demo/beacons'

function channel(){
  let calls=0
  const scene=new Scene()
  const sky=makeOceanSky({style:'sunset'})
  const beacons=createBeacons(scene,{
    sample(x,_z,t,options){
      assert.deepEqual(options,{modeLimit:1024})
      calls++
      return {height:.02*x+.05*t,normal:{x:.1,y:.99,z:.15*Math.sin(t)},
        velocity:{x:0,y:0,z:0},residual:0}
    },
  },sky)
  const [red,green,flare]=scene.children
  if(!(red instanceof InstancedMesh&&green instanceof InstancedMesh&&flare instanceof Mesh))throw Error('Missing marks')
  const matrix=new Matrix4()
  const sample=(t:number,x:number,z:number)=>{
    beacons.update(t,x,z)
    const marks=[]
    const bulbs=flare.geometry.getAttribute('beaconOrigin')
    for(const mark of [red,green]){
      assert.ok(mark.count<=5)
      for(let k=0;k<mark.count;k++){
        mark.getMatrixAt(k,matrix)
        assert.ok(matrix.elements.every(Number.isFinite))
        const position=new Vector3().setFromMatrixPosition(matrix)
        const {x:px,y,z:pz}=position
        const i=(pz-50)/85
        const sign:number=mark===red?1:-1
        assert.ok(Number.isInteger(i)&&i>=0)
        assert.ok(Math.abs(px-12*Math.sin(i*.8)-sign*20)<2e-5)
        assert.ok(Math.abs(y-.02*px-.05*t)<2e-5)
        const top=new Vector3(0,4.43,0).applyMatrix4(matrix)
        assert.ok(top.distanceTo(new Vector3().fromBufferAttribute(bulbs,marks.length))<Math.max(.00001,Math.abs(pz)*1.2e-7))
        assert.ok(top.y>position.y)
        assert.equal(Math.sign(bulbs.getW(marks.length)),sign)
        marks.push(matrix.toArray())
      }
    }
    assert.equal(marks.length,flare.geometry.instanceCount)
    return marks
  }
  return {scene,beacons,sky,sample,count:()=>calls}
}

test('gates, swaying lanterns and headlands survive a reverse transit and a seek',()=>{
  const {scene,beacons,sky,sample,count}=channel()
  const start=sample(0,0,0)
  assert.equal(start.length,4)
  assert.equal(start[0][12],20)
  assert.equal(start[2][12],-20)
  const full=sample(5,0,220)
  assert.equal(full.length,10)
  const calls=count()
  assert.deepEqual(sample(5,0,220),full)
  assert.equal(count(),calls)
  assert.equal(sample(10,510,520).length,0)
  assert.equal(sample(12,0,-400).length,0)
  for(let i=24;i>=0;i--)sample(20-i*.4,15,50+i*85)
  assert.deepEqual(sample(5,0,220),full)
  assert.deepEqual(sample(0,0,0),start)
  assert.equal(scene.children.length,4)
  beacons.dispose()
  sky.dispose()
})

test('steady motion samples each active buoy at 8 Hz, then releases all resources once',()=>{
  const {scene,beacons,sky,sample,count}=channel()
  sample(0,0,220)
  const initial=count()
  assert.equal(initial,20)
  for(let i=1;i<=60;i++)sample(i/60,0,220)
  assert.equal(count()-initial,80)
  const materials=new Set()
  let geometry=0,paint=0,batches=0
  for(const child of scene.children){
    assert.ok(child instanceof Mesh)
    assert.ok(child.geometry.getAttribute('position').array.every(Number.isFinite))
    child.geometry.addEventListener('dispose',()=>geometry++)
    if(child instanceof InstancedMesh)child.addEventListener('dispose',()=>batches++)
    if(!materials.has(child.material)){
      materials.add(child.material)
      child.material.addEventListener('dispose',()=>paint++)
    }
  }
  beacons.dispose()
  beacons.dispose()
  assert.deepEqual([scene.children.length,geometry,paint,batches],[0,4,3,2])
  assert.throws(()=>beacons.update(0,0,0),/disposed/)
  sky.dispose()
})

test('weather changes share one lighting state without rebuilding or owning the sky',()=>{
  const {scene,beacons,sky,sample}=channel()
  const nodes=scene.children.map(child=>(child as Mesh).material)
  const start=sample(0,0,0)
  for(const style of ['day','storm','sunset'] as const){
    sky.update(renderer,0,{style})
    assert.deepEqual(sample(0,0,0),start)
    scene.children.forEach((child,i)=>assert.equal((child as Mesh).material,nodes[i]))
  }
  beacons.dispose()
  sky.update(renderer,2,{style:'day'})
  sky.dispose()
})
