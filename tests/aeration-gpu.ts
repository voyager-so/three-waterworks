import type { WebGPURenderer } from 'three/webgpu'
import { createParticleField } from '../src/particles/field'
import { stepSeconds } from '../src/particles/model'

export async function checkAeration(renderer:WebGPURenderer,full:boolean,frames:number){
  const field=createParticleField({spacing:full?.11:.33,aeration:true})
  const air=field.aeration!
  const samples=[]
  try{
    for(let j=1;j<=frames;j++){
      field.step(renderer,stepSeconds)
      if(j===1||j%12===0||j===frames){
        const f=new Float32Array(await renderer.getArrayBufferAsync(air))
        const p=new Float32Array(await renderer.getArrayBufferAsync(field.positions))
        let sum=0,peak=0,bright=0,active=0,wet=0
        if(f.length!==field.count||!p.every(Number.isFinite))throw Error('Invalid aerated tank state')
        for(let i=0;i<f.length;i++){
          if(!(f[i]>=0&&f[i]<=1))throw Error('Unbounded entrainment')
          sum+=f[i]
          peak=Math.max(f[i],peak)
          if(f[i]>.5)bright++
          if(f[i]>.05)active++
          if(p[i*4+3]>.985)wet+=f[i]
        }
        samples.push({tick:j,n:f.length,peak,mean:sum/f.length,bright,active,denseShare:wet/Math.max(1e-6,sum)})
      }
    }
    if(samples[0].peak!==0)throw Error('Foaming at rest')
    if(frames>=120&&!samples.some(p=>p.peak>.5&&p.bright>=3&&p.mean<.4))throw Error('Expected localized impact foam')
  }finally{field.dispose()}

  // Dissolution over a single quiet step must attenuate a uniformly seeded
  // tracer without changing the pressure solution.
  const seeded=createParticleField({spacing:.33,aeration:true})
  const clear=createParticleField({spacing:.33})
  try{
    seeded.aeration!.array.fill(.5)
    seeded.step(renderer,stepSeconds)
    clear.step(renderer,stepSeconds)
    const [before,after,air]=await Promise.all([clear.positions,seeded.positions,seeded.aeration!]
      .map(async b=>new Float32Array(await renderer.getArrayBufferAsync(b))))
    const worst=before.reduce((d,v,i)=>Math.max(d,Math.abs(after[i]-v)),0)
    if(!(worst<1e-4&&air.every(v=>v>.48&&v<.5)))throw Error('Passive scalar check '+worst)
    return {samples,worst}
  }finally{seeded.dispose();clear.dispose()}
}
