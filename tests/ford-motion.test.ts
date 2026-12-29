import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createFordMotion} from '../demo/ford-motion'
import {createFordTerrain,fordBed,fordGrid} from '../demo/ford-bed'
import {fordStones} from '../demo/ford-rocks'
import {riverTimeStep} from '../src'

test('truck takes over a rolling crossing without resetting momentum or position',()=>{
  const drive=createFordMotion()
  let p=drive.initial
  for(let i=0;i<120;i++)p=drive.advance(1)
  assert.equal(drive.pilot.pose,undefined)
  drive.pilot.engage()
  const snapshot=()=>drive.pilot.pose!
  assert.equal(snapshot().speed,p.speed)
  assert.equal(snapshot().x,p.x)
  assert.ok(Math.abs(p.x)<2&&p.y<0)
  const {input}=drive.pilot
  input.throttle=1;input.rudder=1
  for(let i=0;i<22;i++)drive.advance(1)
  assert.ok(snapshot().z<-.1&&snapshot().x>p.x+1)
  input.throttle=-1
  for(let i=0;i<100;i++)drive.advance(1)
  assert.ok(snapshot().speed<0)
  for(let i=0;i<600;i++)drive.advance(1)
  assert.ok(snapshot().collision&&snapshot().speed===0)
  input.throttle=1;input.rudder=-1
  for(let i=0;i<900;i++){
    p=drive.advance(1.5)
    assert.ok(Math.abs(p.z)<=1.25&&Math.abs(p.x)<=15.7)
    assert.ok(Number.isFinite(p.roll+p.pitch+p.y+p.turnRate))
  }
  assert.ok(p.x>15&&p.collision)
})
test('collision mesh includes exposed boulders and no gaps or extra obstacles along the road',()=>{
  const rocks=fordStones()
  const {geometry,bed,state}=createFordTerrain(rocks.mesh)
  let raised=0
  const {width,height,dx}=fordGrid
  for(let i=0;i<bed.length;i++){
    const x=(i%width+.5-width/2)*dx,z=(Math.floor(i/width)+.5-height/2)*dx
    const rise=bed[i]-fordBed(x,z)
    assert.ok(rise>-.0001)
    if(Math.abs(z)<2.6)assert.ok(rise<.0001)
    if(rise>.3)raised++
  }
  assert.ok(raised>500)
  assert.ok(riverTimeStep(state,fordGrid)>1/120)
  geometry.dispose();rocks.dispose()
})

test('the returning truck is in the channel at seven and seventeen seconds',()=>{
  const drive=createFordMotion()
  for(let tick=1;tick<=1020;tick++){
    const p=drive.advance(1)
    if(tick===420||tick===1020){
      assert.ok(Math.abs(p.x)<1.5&&p.y<0)
      assert.ok(p.speed< -7)
    }
  }
})
