import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector3 } from 'three/webgpu'
import { createRig } from '../demo/cameras'
import { studies } from '../demo/studies'

function fixture(){
  const camera=new PerspectiveCamera(46,1,.1,1100), orbit=camera.clone()
  const controls={
    target:new Vector3(),enabled:true,enablePan:true,minDistance:0,maxDistance:Infinity,
    maxPolarAngle:Math.PI,update:()=>false,
  }
  return {camera,orbit,controls,...createRig(camera,orbit,controls)}
}

test('each camera is finite in portrait and landscape, even at rest',()=>{
  const rig=fixture()
  for(const {id,controls} of studies){
    rig.reset(id)
    for(const [w,h] of [[1920,1080],[390,844]]){
      rig.resize(id,w,h)
      for(const mode of ['orbit','follow','aerial','low']){
        for(const time of [0,4,9,16,32]){
          rig.place(id,mode,{time,cameraFloor:()=>-10,boat:()=>controls.wake?
            {x:time,z:-time,vx:time,vz:time/2}:null})
          const c=rig.camera
          assert.ok([...c.position,...c.quaternion,...c.projectionMatrix.elements].every(Number.isFinite),id+' '+mode)
          assert.equal(rig.controls.enabled,mode==='orbit')
          assert.ok(Math.abs(c.quaternion.length()-1)<1e-6)
        }
      }
    }
  }
})

test('collision and resizing preserve the requested orbit',()=>{
  const rig=fixture()
  rig.reset('reef')
  const p=rig.orbit.position.clone()
  rig.place('reef','orbit',{time:0,cameraFloor:()=>20,boat:()=>null})
  assert.equal(rig.camera.position.y,20)
  assert.deepEqual(rig.orbit.position,p)
  rig.resize('reef',375,800)
  assert.ok(rig.orbit.position.z>p.z)
  rig.resize('reef',1920,1080)
  assert.ok(rig.orbit.position.distanceTo(p)<1e-10)
})

test('switching out of a dive restores orbit limits and near clipping',()=>{
  const rig=fixture()
  rig.reset('dive')
  const p=rig.orbit.position.clone()
  rig.resize('dive',390,844)
  assert.deepEqual(rig.orbit.position,p)
  assert.equal(rig.camera.near,.05)
  const projection=rig.camera.projectionMatrix.clone()
  rig.reset('rescue')
  assert.equal(rig.camera.near,.1)
  assert.ok(!projection.equals(rig.camera.projectionMatrix))
  assert.equal(rig.controls.minDistance,11)
  assert.equal(rig.controls.maxDistance,45)
  assert.ok(rig.controls.maxPolarAngle<Math.PI/2)
})
