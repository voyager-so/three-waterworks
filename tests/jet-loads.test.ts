import { testRenderer as renderer } from './frame-fixtures'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBasinReference } from '../src/basin/field'
import { createJetDrive, jetLoads } from '../demo/jet-loads'

const jets=[-1.2,1.2].map(z=>({x:-.6,z,vx:4.12,vy:-5.24,radius:.102}))

test('jet forcing is repeatable across render cadences and ceases on valve closure',()=>{
  function simulate(hz:number){
    const tank=createBasinReference({width:4,depth:5,columns:65,rows:81})
    let calls=0,peak=0
    const drive=createJetDrive(jets,p=>{calls++;tank.setPressures(p)})
    for(const flow of [1,0]){
      for(let i=0;i<hz;i++){
        drive(1/hz,flow,dt=>tank.step(renderer,dt))
        for(let j=0;j<tank.field.length;j+=4)peak=Math.max(peak,Math.abs(tank.field[j]))
      }
    }
    assert.equal(calls,14)
    assert.ok(peak>.02&&peak<.15,'peak '+peak)
    assert.equal(tank.time,2)
    return tank.field
  }
  const a=simulate(60)
  for(const hz of [24,59,144])assert.deepEqual(simulate(hz),a)
  assert.deepEqual(jetLoads(jets,0,1),[])
  assert.throws(()=>jetLoads(jets,NaN,1),RangeError)
})
