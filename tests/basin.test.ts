import { testRenderer as renderer } from './frame-fixtures'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBasinField, createBasinReference } from '../src/basin/field'

const small={width:3,depth:4,columns:57,rows:65}
type Tank=ReturnType<typeof createBasinReference>
function volume({field,width,depth,columns:n,rows:m}:Tank){
  let sum=0
  for(let z=0;z<m;z++)for(let x=0;x<n;x++){
    const area=(x===0||x===n-1?.5:1)*(z===0||z===m-1?.5:1)
    sum+=area*field[4*(z*n+x)]
  }
  return sum*width*depth/((n-1)*(m-1))
}

test('basin validates inputs and limits catch-up independently of frame rate',()=>{
  for(const opts of [{width:-1},{depth:NaN},{columns:2.5},{rows:2},{waveSpeed:1000},{damping:-1}]){
    assert.throws(()=>createBasinField(opts),RangeError)
  }
  const cpu=createBasinReference(small),other=createBasinReference(small)
  for(const tank of [cpu,other]){
    tank.splash(.17,0,1)
    tank.splash(-.3,0,.6)
    assert.throws(()=>tank.step(renderer,-1),RangeError)
    assert.throws(()=>tank.splash(NaN,0,0),RangeError)
  }
  cpu.step(renderer,3)
  for(let i=0;i<24;i++)other.step(renderer,1/240)
  assert.ok(Math.abs(cpu.time-.1)<1e-10)
  assert.deepEqual(cpu.field,other.field)
  cpu.dispose()
  cpu.dispose()
  assert.throws(()=>cpu.step(renderer,0),/disposed/)
  const gpu=createBasinField()
  assert.equal(gpu.field.count,257*385)
  assert.equal(gpu.dt,1/120)
  gpu.dispose()
  gpu.dispose()
  assert.throws(()=>gpu.splash(0,0),/disposed/)
})

test('Mexican-hat impulses and sustained pressure conserve volume at corners and walls',()=>{
  const tank=createBasinReference(small)
  const {rows:m,columns:n,field}=tank
  tank.splash(-1.5,2,.8,.23)
  tank.splash(1.46,-1.7,.7,.14)
  tank.setPressure(-1.37,.26,.1,.45)
  let peak=0
  for(let i=0;i<180;i++){
    if(i===80)tank.setPressure(0,0,0)
    tank.step(renderer,1/60)
    assert.ok(Math.abs(volume(tank))<1e-5)
    for(let x=0;x<n;x++){
      assert.equal(field[x*4+2],0)
      assert.equal(field[(x+n*(m-1))*4+2],0)
    }
    for(let z=0;z<m;z++){
      assert.equal(field[z*n*4+1],0)
      assert.equal(field[((z+1)*n-1)*4+1],0)
    }
    peak=Math.max(peak,-field[(m-1)*n*4])
  }
  assert.ok(peak>.04&&peak<.15)
})

test('standing modes match discrete dispersion and approach physical wave speed',()=>{
  const s=createBasinReference({...small,damping:0})
  const {width,depth,columns:n,rows:m,field,dt}=s
  const kx=3*Math.PI/width,kz=2*Math.PI/depth
  const dx=width/(n-1),dz=depth/(m-1)
  const lambda=4*((Math.sin(.5*kx*dx)/dx)**2+(Math.sin(.5*kz*dz)/dz)**2)
  const angle=Math.acos(1-.5*(2.75*dt)**2*lambda)
  const speed=angle/dt/Math.hypot(kx,kz)
  assert.ok(Math.abs(speed/2.75-1)<.002)
  for(let j=0;j<m;j++)for(let i=0;i<n;i++){
    field[(j*n+i)*4]=.1*Math.cos(i*dx*kx)*Math.cos(j*dz*kz)
  }
  for(let i=1;i<=300;i++){
    s.step(renderer,dt)
    const target=.1*Math.cos((i+.5)*angle)/Math.cos(.5*angle)
    assert.ok(Math.abs(field[0]-target)<1e-5)
  }
})

test('pressure holds a static depression and damping dissipates it after release',()=>{
  const tank=createBasinReference({...small,damping:3})
  const k=4*((small.rows>>1)*small.columns+(small.columns>>1))
  tank.setPressure(0,0,.09,.38)
  for(let i=0;i<40;i++)tank.step(renderer,.1)
  assert.ok(tank.field[k]<-.08&&tank.field[k]>-.09)
  tank.setPressure(0,0,0)
  for(let i=0;i<40;i++)tank.step(renderer,.1)
  assert.ok(Math.abs(tank.field[k])<.001)
})

test('simultaneous jet loads preserve mass and invalid replacements keep the previous forces',()=>{
  const a=createBasinReference(small),b=createBasinReference(small)
  const pair=[{x:0,z:-1,head:.04,radius:.21},{x:0,z:1,head:.04,radius:.21}]
  a.setPressures(pair)
  b.setPressures(pair)
  assert.throws(()=>a.setPressures([pair[0],{...pair[1],head:NaN}]),RangeError)
  for(let j=0;j<60;j++){
    a.step(renderer,1/60)
    b.step(renderer,1/60)
    assert.ok(Math.abs(volume(a))<1e-6)
  }
  assert.deepEqual(a.field,b.field)
  const at=(row:number)=>a.field[4*(row*a.columns+28)]
  assert.ok(at(16)<-.02)
  assert.ok(Math.abs(at(16)-at(48))<1e-6)
  a.setPressures([])
  for(let j=0;j<10;j++)a.step(renderer,.05)
  assert.ok(at(16)>-.02)
  a.dispose()
  b.dispose()
})
