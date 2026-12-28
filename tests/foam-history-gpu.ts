import type { StorageBufferAttribute, WebGPURenderer } from 'three/webgpu'
import { createInteractionField } from '../src/interaction'

/** Readback is confined to this test. Verify transport by a one-tick
 * reference at the centre of a patch of uniform eastward flow. */
export async function checkFoamHistoryGPU(renderer:WebGPURenderer){
  const n=65,k=4*(32*n+32),dt=1/60
  const read=async(b:StorageBufferAttribute)=>new Float32Array(await renderer.getArrayBufferAsync(b))
  const field=createInteractionField({foamHistory:true,size:n,style:'reef',swellScale:0})
  const memory=field.foamHistory!
  const check=(ok:boolean,msg:string)=>{if(!ok)throw Error(msg)}
  try{
    for(let i=0;i<n*n;i++)field.field.array[4*i+1]=.8
    memory.array[k]=.7;memory.array[k+3]=.6
    field.step(renderer,dt)
    const moved=await read(memory)
    const u=.8*Math.exp(-.56*dt)+.3*Math.cos(.61*dt)
    const v=.3*Math.sin(-.72*dt)
    const retain=1-dt*(u+Math.abs(v))
    const expected=[.7*retain*Math.exp(-2.16*dt),dt*u*Math.exp(-.65*dt),
      dt*v*Math.exp(-.65*dt),.6*retain*Math.exp(-.29*dt)]
    const error=Math.max(...expected.map((val,i)=>Math.abs(moved[k+i]-val)))
    check(error<2e-5 && moved[k+4]>.002 && moved[k-4]===0,'wrong advection '+error)
    // Following the peak instead of one fixed cell separates aging from displacement.
    for(let i=0;i<24;i++)field.step(renderer,dt)
    const aged=await read(memory)
    let fresh=0,below=0
    for(let i=0;i<aged.length;i+=4){
      check(aged[i]>=0 && aged[i]<=1 && aged[i+3]>=0 && aged[i+3]<=1 &&
        Math.abs(aged[i+1])<3.6 && Math.abs(aged[i+2])<3.6,'invalid history at '+i)
      if(Math.abs(i/4%n-32)<6 && Math.abs(Math.floor(i/4/n)-32)<6){
        fresh+=aged[i]
        below+=aged[i+3]
      }
    }
    check(fresh>.1 && fresh<.5 && below>fresh*1.4,'invalid decay '+fresh+' '+below)
    field.splash(0,0,1)
    field.step(renderer,dt)
    const hit=await read(memory)
    check(hit[k]>.85 && hit[k+3]>.65,'missing splash tracer')
    field.setRocks([{x:0,z:0,radius:1}])
    field.step(renderer,dt)
    check((await read(memory)).slice(k,k+4).every(x=>x===0),'foam inside obstacle')
    const wake=async(hz:number,history:boolean)=>{
      const sim=createInteractionField({foamHistory:history,size:n,style:'reef',swellScale:0})
      try{
        const boat=(t:number)=>({x:t*6,z:0,vx:6,vz:0})
        sim.step(renderer,0,{boat:boat(0)})
        for(let i=1;i<=hz/3;i++)sim.step(renderer,1/hz,{boat:boat(i/hz)})
        return {water:await read(sim.field),foam:sim.foamHistory?await read(sim.foamHistory):null}
      }finally{sim.dispose()}
    }
    const a=await wake(30,true),b=await wake(60,true),plain=await wake(60,false)
    let cadence=0,parity=0,peak=0
    for(let i=0;i<a.water.length;i++){
      cadence=Math.max(cadence,Math.abs(a.foam![i]-b.foam![i]))
      parity=Math.max(parity,Math.abs(plain.water[i]-b.water[i]))
      if(i%4===0)peak=Math.max(peak,b.foam![i])
    }
    check(cadence<1e-4 && parity<1e-4 && peak>.3,'wake mismatch '+JSON.stringify({cadence,parity,peak}))
    return {error,fresh,below,peak,cadence,parity}
  }finally{field.dispose()}
}
