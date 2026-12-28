import {test} from 'node:test'
import assert from 'node:assert/strict'
import {coastLevel} from '../src/coast/level'

function close(actual:number,expected:number){
  assert.ok(Math.abs(actual-expected)<1e-9,`${actual} vs ${expected}`)
}

test('a sloping basin has the expected equilibrium area and volume over a spring and neap cycle',()=>{
  const drive=coastLevel({range:2,period:60,phase:Math.PI,second:{range:.4,period:48,phase:Math.PI}})
  // Still-water reference per metre of width. Integrate cell centres
  // independently of the closed form used by the GPU comparison.
  const slope=.2,dx=.05
  for(let frame=0;frame<=240*60;frame++){
    if(frame)drive.advance(frame/60)
    if(frame%3600)continue
    const stage=[-1.2,-1,-.8,-1,-1.2][frame/3600]
    close(drive.value,stage)
    let wet=0,volume=0
    for(let j=0;j<640;j++){
      const h=drive.value+3-slope*(j+.5)*dx
      if(h>0){wet+=dx;volume+=dx*h}
    }
    close(wet,(stage+3)/slope)
    close(volume,.5*(stage+3)**2/slope)
  }
})

test('abrupt changes slew at a bounded rate, preserve phase and recover after invalid input',()=>{
  const drive=coastLevel(1)
  drive.setLevel(t=>t<2?-1:1)
  close(drive.advance(1/60),1-.25/60)
  for(let i=2;i<=120;i++)drive.advance(i/60)
  close(drive.value,1-118*.25/60)
  drive.setLevel(0)
  for(let i=121;i<300;i++)drive.advance(i/60)
  close(drive.value,0)
  drive.setLevel({range:2,period:60})
  close(drive.advance(15),0)
  drive.setLevel(()=>NaN)
  assert.throws(()=>drive.advance(16),RangeError)
  close(drive.value,0)
})

test('invalid levels and constituents fail before simulation',()=>{
  for(const source of [Infinity,-1.501,()=>NaN,{range:-1,period:40},{range:1,period:0},
    {range:2,period:40,phase:NaN},{range:2,period:40,second:{range:1.2,period:60}},
    {range:1,period:40,second:{range:1,period:Infinity}}])
    assert.throws(()=>coastLevel(source),RangeError)
})

test('public level control uses solver ticks, with no display-time jumps',async()=>{
  const {Scene}=await import('three/webgpu')
  const {createCoast}=await import('../src')
  const scene=new Scene()
  const coast=createCoast(scene,()=>-1,{level:-1,quality:'low'})
  const renderer={hasInitialized:()=>true,compute(){}} as unknown as import('three/webgpu').WebGPURenderer
  coast.setLevel(1)
  coast.update(renderer,47)
  close(coast.level,-1)
  coast.step(renderer,.05)
  close(coast.level,-1+.25*.05)
  coast.dispose()
  assert.throws(()=>coast.setLevel(0),/disposed/)
  const legacy=createCoast(scene,()=>-1,{quality:'low'})
  assert.throws(()=>legacy.setLevel(.5),/Initialize/)
  legacy.dispose()
})
