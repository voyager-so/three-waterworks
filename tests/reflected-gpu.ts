import {StorageBufferAttribute, WebGPURenderer} from 'three/webgpu'
import {Fn,instanceIndex,storage,vec3,vec4} from 'three/tsl'
import {makeOceanSky} from '../src/spectral/sky'

// Sample signed elevations with the sun 5 degrees above the horizon. The
// brightest atmospheric lobe should appear just once in the upper half.
export async function probe(){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  const sky=makeOceanSky({style:'sunset'})
  const result=new StorageBufferAttribute(513,4)
  const out=storage(result,'vec4')
  const pass=Fn(()=>{
    const y=instanceIndex.toFloat().sub(256).div(1024)
    const ray=vec3(-.52,y,-.853)
    out.element(instanceIndex).assign(vec4(sky.reflection(ray),1))
  })().compute(513)
  try{
    renderer.compute(pass)
    const data=new Float32Array(await renderer.getArrayBufferAsync(result))
    if(data.some(v=>!Number.isFinite(v)||v<0))throw Error('Invalid reflected radiance')
    const luminance=Array.from({length:513},(_,i)=>data[i*4]*.2126+data[i*4+1]*.7152+data[i*4+2]*.0722)
    const horizon=luminance[256],below=luminance[166],above=luminance[346]
    if(!(above>below*1.5&&horizon>below&&Math.abs(luminance[255]-horizon)<.02*horizon))
      throw Error('Inverted solar halo or a discontinuity across the horizon')
    return {horizon,above,below}
  }finally{
    pass.dispose()
    result.dispose()
    sky.dispose()
    renderer.dispose()
  }
}
