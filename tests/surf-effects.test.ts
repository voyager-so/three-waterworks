import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Scene } from 'three/webgpu'
import { BREAKER_PERIOD, breakerClock, breakerEdge, breakerLip } from '../src/breaker-profile'
import { swashFront } from '../src/swash'
import { createSurfEffects } from '../src/surf-effects'

test('run-up crosses the cycle seam and recedes from its wet sand maximum',()=>{
  for(let x=-20;x<=20;x++){
    const t=(phase:number)=>(phase-breakerClock(x,0))*BREAKER_PERIOD
    const z=(phase:number)=>swashFront(x,t(phase))
    assert.ok(z(.90)<4.1)
    assert.ok(z(1.145)>9 && z(1.145)<10)
    assert.ok(z(1.145)>z(1.30) && z(1.30)>z(1.55))
    assert.ok(Math.abs(z(.999999)-z(.000001))<.0001)
    assert.ok(Math.abs(z(-.894)-z(1.106))<.0001)
  }
})

test('spray births align with the overturning lip and clear the scene on disposal',()=>{
  const scene=new Scene()
  const overlay=createSurfEffects(scene)
  const plume=overlay.air.mesh
  assert.ok(plume instanceof Mesh)
  const births=overlay.air.records
  for(let i=0;i<births.count;i+=3*89){
    const lip=breakerLip(births.getX(i),-births.getW(i)*BREAKER_PERIOD)
    assert.ok(Math.abs(lip.y-births.getY(i))<.037)
    assert.ok(Math.abs(lip.z-births.getZ(i))<.081)
  }
  overlay.update(10,false)
  assert.equal(plume.visible,false)
  overlay.update(0,true)
  assert.equal(plume.visible,true)
  for(const t of [4.5,-3.5,12.5]){
    overlay.update(t,true)
    assert.equal(plume.visible,false)
  }
  overlay.update(-.3,true)
  assert.equal(plume.visible,true)
  overlay.dispose()
  assert.equal(scene.children.length,0)
})

test('the edge source follows the surface through free fall and stops at contact',()=>{
  for(let x=-20;x<=20;x+=.067){
    const {impactTime,impactZ,impactEnergy}=breakerEdge(x,0)
    const hit=breakerEdge(x,impactTime)
    assert.ok(Math.abs(hit.position.y)<1e-12)
    assert.ok(Math.abs(hit.position.z-impactZ)<1e-12)
    assert.ok(hit.velocity.y<0&&hit.velocity.y**2<2*9.81*breakerLip(x,impactTime).height)
    assert.ok(Math.abs(impactEnergy-500*hit.thickness*hit.velocity.y**2)<1e-8)
    for(let i=1;i<=24;i++){
      const t=impactTime-i/60
      const {position,velocity,thickness}=breakerEdge(x,t)
      const lip=breakerLip(x,t)
      assert.deepEqual(position,{x,y:lip.y,z:lip.z})
      assert.ok(position.y>0&&thickness>0)
      assert.ok(Math.abs(velocity.z-(lip.z-breakerLip(x,t-1/240).z)*240)<1e-10)
    }
  }
})

test('airborne water uses separate releases without the falling curtain',()=>{
  for(const high of [false,true]){
    const scene=new Scene(),effects=createSurfEffects(scene,undefined,high)
    assert.equal(scene.getObjectByName('Falling sheet'),undefined)
    assert.equal(scene.getObjectByName('Offshore wind and barrel mist'),undefined)
    const wind=effects.air.mesh
    const trail=scene.getObjectByName('Trailing foam')
    if(high){
      assert.ok(wind instanceof Mesh&&trail instanceof Mesh)
      const sources=effects.air.particles.geometry.getAttribute('lipBirth')
      effects.update(8.1,false)
      assert.equal(wind.visible,false)
      assert.equal(trail.visible,true)
      effects.update(-.2,true,0)
      assert.equal(trail.visible,false)
      assert.equal(wind.visible,true)
      assert.ok('version' in sources&&sources.version===0)
    }else assert.equal(trail,undefined)
    effects.dispose()
    assert.equal(scene.children.length,0)
  }
})
