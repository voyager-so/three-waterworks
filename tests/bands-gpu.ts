import { StorageBufferAttribute, type WebGPURenderer } from 'three/webgpu'
import { Fn, instanceIndex, storage, textureLoad, uint, uvec2 } from 'three/tsl'
import { createWaveBands } from '../src/spectral/bands'
import { createSpectralProbe } from '../src/spectral/probe'

/** Test the texture packing consumed by the vertex stage, including half-float
 * quantization. Query all three commensurate lattices at the same world points. */
export async function checkBandMaps(renderer:WebGPURenderer){
  const size=128
  const sea=createWaveBands({size,choppiness:.7,windSpeed:9})
  const probe=createSpectralProbe(sea.bands.map(b=>b.spectrum),{maxModes:Infinity})
  const data=new StorageBufferAttribute(16,4)
  const dst=storage(data,'vec4')
  const pass=Fn(()=>{
    const x=instanceIndex.mul(uint(17)).add(uint(3))
    const z=instanceIndex.mul(uint(41)).add(uint(1))
    const values=sea.bands.map(({length,shape})=>{
      const factor=uint(512/length)
      return textureLoad(shape,uvec2(x.mul(factor).mod(uint(size)),z.mul(factor).mod(uint(size))))
    })
    dst.element(instanceIndex).assign(values[0].add(values[1]).add(values[2]))
  })().compute(16)
  try{
    let worst=0
    for(const t of [0,1.5]){
      sea.update(renderer,t)
      renderer.compute(pass)
      const result=new Float32Array(await renderer.getArrayBufferAsync(data))
      for(let i=0;i<16;i++){
        const x=(17*i+3)%size*4,z=(41*i+1)%size*4
        const point=probe.sample(x+result[i*4],z+result[i*4+2],t)
        worst=Math.max(worst,Math.abs(point.height-result[i*4+1]))
      }
    }
    if(!(worst<.002))throw Error('Packed ocean map error '+worst)
    return {worst}
  }finally{
    pass.dispose()
    data.dispose()
    sea.dispose()
  }
}
