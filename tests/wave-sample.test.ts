import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene } from 'three/webgpu'
import { sampleWavesAt, sampleWaves, createOcean } from '../src/index.js'

function close(a:number,b:number,eps=1e-7){
  assert.ok(Math.abs(a-b)<eps,`${a} vs ${b}`)
}
const d=1e-5
test('the coastal wave probe matches height and finite differences across sea states',()=>{
  for(const style of ['reef','sunset','storm'] as const){
    for(let i=0;i<30;i++){
      const x=i*2.8,z=2-.53*i,t=.125*i
      const f=(dx=0,dz=0,dt=0)=>sampleWaves(x+dx,z+dz,t+dt,style)
      const {height,velocity,normal:n}=sampleWavesAt(x,z,t,style)
      assert.equal(height,f())
      close(Math.hypot(n.x,n.y,n.z),1)
      close(-n.x/n.y,(f(d)-f(-d))/(2*d))
      close(-n.z/n.y,(f(0,d)-f(0,-d))/(2*d))
      close(velocity.y,(f(0,0,d)-f(0,0,-d))/(2*d))
    }
  }
  assert.throws(()=>sampleWavesAt(0,NaN,0,'reef'),RangeError)
})
test('the normal follows the shoreline taper, including its spatial derivative',()=>{
  const ocean=createOcean(new Scene(),{shoreline:{start:-2,end:5},swellScale:1.45})
  try{
    for(const z of [-3,-1.99,0,3,4.99,6]){
      const a=ocean.sample(3,z)
      close(a.height,ocean.elevation(3,z))
      close(-a.normal.z/a.normal.y,(ocean.elevation(3,z+d)-ocean.elevation(3,z-d))/(2*d))
      if(z>5)close(Math.hypot(a.velocity.x,a.velocity.y,a.velocity.z),0)
    }
  }finally{ocean.dispose()}
})
