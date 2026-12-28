import { StorageBufferAttribute, WebGPURenderer } from 'three/webgpu'
import {createSpindrift} from '../src/spindrift.js'

/** Feed a translating, decaying film from a steep one-dimensional wave.
 * Read back both buffers to verify ordering as well as the physical sign. */
export async function probe(){
  const renderer=new WebGPURenderer()
  await renderer.init()
  const width=15,height=3,dx=.2,dt=1/60
  const state=new StorageBufferAttribute(width*height,4),foam=new StorageBufferAttribute(width*height,4)
  const caps=createSpindrift({state,foam},{width,height,dx})
  const fill=(mode:'still'|'jump'|'uniform')=>{
    for(let i=0;i<state.count;i++){
      const col=i%width
      const h=mode==='jump'?col<7?1.4:col===7?1:.6:1
      const v=mode==='still'?0:mode==='jump'?col<7?2:col===7?1:0:1.2
      state.setXYZW(i,h,h*v,0,0)
    }
    state.needsUpdate=true
  }
  const sample=async()=>{
    caps.step(renderer,dt)
    return new Float32Array(await renderer.getArrayBufferAsync(caps.field))
  }
  const check=(ok:boolean,label:string)=>{if(!ok)throw Error('Spindrift '+label)}
  try{
    fill('still')
    check((await sample()).every(x=>x===0),'false emission')
    fill('jump')
    const jump=await sample()
    const k=(width+7)*2
    check(jump[k]>.99&&jump[k+1]===jump[k],'weak front')
    fill('uniform')
    const transported=await sample()
    const weight=1.2*dt/dx
    const decay=Math.exp(-.81*dt)
    for(let j=1;j<width;j++){
      const i=(width+j)*2
      const expected=decay*((1-weight)*jump[i+1]+weight*jump[i-1])
      check(transported[i]===0&&Math.abs(transported[i+1]-expected)<1e-5,'wrong sign or decay at '+j)
    }
    check(transported[k+5]>0&&transported[k-3]===0,'asymmetric drift')
    return {crest:jump[k],retained:transported[k+1],downstream:transported[k+5]}
  }finally{
    caps.dispose();state.dispose();foam.dispose()
    await renderer.dispose()
  }
}
