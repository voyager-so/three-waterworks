import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Mesh, Scene } from 'three/webgpu'
import { BREAKER_PERIOD, breakerClock, breakerLip } from '../src/breaker-profile'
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
  const plume=scene.children.find(m=>m.name==='Windblown crest spray')
  assert.ok(plume instanceof Mesh)
  const births=plume.geometry.getAttribute('lipBirth')
  for(let i=0;i<births.count;i+=89){
    const lip=breakerLip(births.getX(i),-births.getW(i)*BREAKER_PERIOD)
    assert.ok(Math.abs(lip.y-births.getY(i))<.037)
    assert.ok(Math.abs(lip.z-births.getZ(i))<.081)
  }
  overlay.update(10,false)
  assert.equal(plume.visible,false)
  overlay.update(0,true)
  assert.equal(plume.visible,true)
  overlay.dispose()
  assert.equal(scene.children.length,0)
})

test('high quality sheets carry time-ordered samples of the same lip into free fall',()=>{
  for(const high of [false,true]){
    const scene=new Scene(),effects=createSurfEffects(scene,undefined,high)
    const film=scene.getObjectByName('Falling sheet')
    const wind=scene.getObjectByName('Offshore wind and barrel mist')
    const trail=scene.getObjectByName('Trailing foam')
    if(high){
      assert.ok(film instanceof Mesh&&wind instanceof Mesh&&trail instanceof Mesh)
      const points=film.geometry.getAttribute('position')
      const shed=film.geometry.getAttribute('shed')
      for(let i=0;i<points.count;i+=97){
        const tip=breakerLip(points.getX(i),-shed.getX(i)*BREAKER_PERIOD)
        assert.ok(Math.hypot(points.getZ(i)-tip.z,points.getY(i)-tip.y)<.00002)
        assert.ok(shed.getZ(i)<=0&&shed.getW(i)>0)
      }
      const row=film.geometry.parameters.widthSegments+1
      for(let i=row;i<points.count;i+=row){
        assert.equal(points.getX(i),points.getX(i-row))
        assert.ok(shed.getY(i)>shed.getY(i-row))
        assert.ok(shed.getX(i)<shed.getX(i-row))
      }
      effects.update(8.1,false)
      assert.equal(film.visible||wind.visible,false)
      assert.equal(trail.visible,true)
      effects.update(-.2,true,0)
      assert.equal(trail.visible,false)
      assert.equal(film.visible&&wind.visible,true)
      assert.equal(shed.version,0)
    }else assert.equal(film??wind??trail,undefined)
    effects.dispose()
    assert.equal(scene.children.length,0)
  }
})
