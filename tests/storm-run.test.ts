import {PlaneGeometry} from 'three/webgpu'
import {rockSlices} from '../demo/rock-slices'
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {harbourRun,skerries} from '../demo/storm-run'

test('harbour autopilot clears the helm chart with room for the hull',()=>{
  for(let i=0;i<=7400;i++){
    const t=i/100,{x,z,vx,vz}=harbourRun(t)
    for(const reef of skerries)
      assert.ok(Math.hypot(x-reef.x,z-reef.z)>1.8*reef.radius+2.3)
    const next=harbourRun(t+.001)
    assert.ok(Math.hypot((next.x-x)*1000-vx,(next.z-z)*1000-vz)<.001)
  }
})

test('horizontal cuts through an open rock retreat with height and keep their metric spacing',()=>{
  const slope=new PlaneGeometry(6,6).rotateX(-Math.PI/2)
  const p=slope.attributes.position
  for(let i=0;i<p.count;i++)p.setY(i,p.getX(i))
  const {distances:map}=rockSlices([slope],64,.125,-4,-4)
  const at=(x:number,z:number)=>map.slice((32+x*8+(32+8*z)*64)*4,(33+x*8+(32+8*z)*64)*4)
  assert.deepEqual([...at(0,0)],[-1.1875,-.4375,.3125,1.0625])
  assert.deepEqual([...at(2,3.5)],[.4375,.4375,.4375,.4375])
  slope.dispose()
})
