import { StorageBufferAttribute, WebGPURenderer } from 'three/webgpu'
import { createBackwash } from '../src/backwash.js'

/** Four independent columns. Quiet shoal, pulse, rapid drainage, dry sand. */
export async function probe(){
  const renderer=new WebGPURenderer()
  await renderer.init()
  const state=new StorageBufferAttribute(4,4)
  const layer=createBackwash(state,{drySeconds:5})
  const check=(ok:boolean,message:string)=>{if(!ok)throw Error('Backwash '+message)}
  const sample=async(dt:number)=>{
    state.needsUpdate=true
    layer.step(renderer,dt)
    const a=new Float32Array(await renderer.getArrayBufferAsync(layer.film))
    check(a.every(v=>v>=0&&v<=1),'non-finite or unbounded scalar')
    check(a[1]===0&&a[2]===0&&a[12]===0&&a[13]===0&&a[14]===0,'activity on still or dry ground')
    return a
  }
  try{
    state.setX(0,.05)
    state.setX(2,.08)
    await sample(0)
    state.setXYZW(1,.055,0,.13,0)
    state.setX(2,.012)
    const advancing=await sample(1/60)
    check(advancing[5]>.99&&advancing[10]>.8,'missing uprush or drainage')
    state.setXYZW(1,0,0,0,0)
    state.setX(2,0)
    const falling=await sample(1/60)
    check(falling[6]>.8&&falling[4]>.98,'missing residue on dry sand')
    const held=await sample(0)
    check(held.every((v,i)=>v===falling[i]),'changed when paused')
    const old=await sample(1)
    check(old[6]>.3&&old[6]<.5&&Math.abs(old[4]-(1-(1+1/60)/5)**2)<1e-5,'wrong decay')
    const exposed=await sample(5)
    check(exposed[4]===0&&exposed[6]<.02,'never dries')
    return {uprush:advancing[5],deposited:falling[6],oneSecond:old[6],sixSeconds:exposed[6]}
  }finally{
    layer.dispose()
    state.dispose()
    await renderer.dispose()
  }
}
