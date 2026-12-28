import { StorageBufferAttribute, type WebGPURenderer, type ComputeNode } from 'three/webgpu'
import { Fn, If, instanceIndex, storage, textureLoad, uint, uvec2 } from 'three/tsl'
import { createWaveBands } from '../src/spectral/bands'
import type { FFTSize } from '../src/spectral/ifft'

type Sea=ReturnType<typeof createWaveBands>
function inspect(renderer:WebGPURenderer,sea:Sea,size:FFTSize,split=false){
  const maps=sea.bands.flatMap(b=>[b.shape,b.slope])
  const count=(4*size*size-1)/3
  const out=new StorageBufferAttribute(count*maps.length,4)
  const dst=storage(out,'vec4')
  const read=Fn(()=>{
    const i=instanceIndex
    // One separate submission after all writes. Binding these maps for
    // sampling triggers Three's lazy mipmap generation.
    for(let n:number=size,level=0,start=0;n>=1;start+=n*n,n/=2,level++){
      If(i.greaterThanEqual(uint(start)).and(i.lessThan(uint(start+n*n))),()=>{
        const j=i.sub(uint(start))
        const xy=uvec2(j.mod(uint(n)),j.div(uint(n)))
        maps.forEach((map,k)=>{
          dst.element(i.add(uint(k*count))).assign(textureLoad(map,xy,level))
        })
      })
    }
  })().compute(count)
  // Test-only r188 access to the inverse transform buffers and full
  // precision foam history, never exposed by the public ocean.
  type Binding={isStorageBuffer?:boolean,attribute:StorageBufferAttribute}
  const { _bindings }=renderer as unknown as {_bindings:{getForCompute(p:ComputeNode):{bindings:Binding[]}[]}}
  return {
    async sample(t:number){
      const buffers:StorageBufferAttribute[]=[]
      let submissions=0
      const capture={backend:renderer.backend,compute(nodes:ComputeNode|ComputeNode[]){
        if(split){
          // Recreate the unbatched schedule using the same kernels. Submit
          // evolution, A pair, B pair and packing individually for each band.
          if(!Array.isArray(nodes)||nodes.length!==18)throw Error('Expected 18 ocean dispatches')
          for(let j=0;j<18;j+=6){
            renderer.compute(nodes[j])
            renderer.compute(nodes.slice(j+1,j+3))
            renderer.compute(nodes.slice(j+3,j+5))
            renderer.compute(nodes[j+5])
            submissions+=4
          }
        }else{
          submissions++
          renderer.compute(nodes)
        }
        for(const node of [nodes].flat()){
          if(node.name!=='Resolve ocean displacement and normal')continue
          const bindings=_bindings.getForCompute(node).flatMap(group=>group.bindings)
          for(const binding of bindings)if(binding.isStorageBuffer)buffers.push(binding.attribute)
        }
      }} as unknown as WebGPURenderer
      sea.update(capture,t)
      renderer.compute(read)
      if(buffers.length!==9)throw Error('Expected three pairs of spatial buffers and three foam histories')
      const values=await Promise.all([...buffers,out].map(buffer=>renderer.getArrayBufferAsync(buffer)))
      return {submissions,values}
    },
    dispose(){read.dispose();out.dispose();sea.dispose()}
  }
}

export async function checkBandBatch(renderer:WebGPURenderer,size:FFTSize=128){
  const options={size,windSpeed:12,choppiness:1.1,seed:174}
  const reference=inspect(renderer,createWaveBands(options),size,true),candidate=inspect(renderer,createWaveBands(options),size)
  let checked=0,old=0,current=0
  try{
    for(const t of [1,0,.3]){
      const a=await reference.sample(t), b=await candidate.sample(t)
      old+=a.submissions
      current+=b.submissions
      if(a.submissions!==12||b.submissions!==1)throw Error('Expected one batch')
      a.values.forEach((buf,i)=>{
        const words=new Uint32Array(buf),other=new Uint32Array(b.values[i])
        const values=new Float32Array(buf)
        let peak=0
        for(let j=0;j<words.length;j++){
          if(words[j]!==other[j])throw Error(`time ${t} buffer ${i} word ${j}: ${words[j]} vs ${other[j]}`)
          peak=Math.max(peak,Math.abs(values[j]))
        }
        if(!(Number.isFinite(peak)&&(peak>0||values.length===size*size)))throw Error('Invalid buffer '+i)
        if(i===9){
          // Shape includes Jacobian in W and slope.z likewise in Z.
          // At every LOD the mean Jacobian must be near unity.
          let start=0
          for(let k=0;k<6;k++)for(let n:number=size;n>=1;n/=2){
            let sum=0
            for(let p=0;p<n*n;p++)sum+=values[4*(start+p)+(k%2===0?3:2)]
            if(!(Math.abs(sum/(n*n)-1)<.02))throw Error(`map ${k}, n ${n}, mean Jacobian ${sum/(n*n)}`)
            start+=n*n
          }
        }
        checked+=words.length
      })
    }
    return {size,checked,old,current}
  }finally{reference.dispose();candidate.dispose()}
}
