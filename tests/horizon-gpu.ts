import {
  DataTexture, DataUtils, HalfFloatType, LinearFilter, RepeatWrapping,
  StorageBufferAttribute, WebGPURenderer, type Node,
} from 'three/webgpu'
import {Fn,float,storage,texture,vec2,vec3} from 'three/tsl'
import {waveVisibility} from '../src/spectral/horizon'

// A one-metre ridge three metres up-sun casts a shadow at grazing
// incidence. Move it behind the receiver to check displaced coordinates.
export async function probe(){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  const n=128
  const map=(last:number,dx=0,height=1)=>{
    const data=new Uint16Array(n*n*4)
    for(let i=0;i<n*n;i++){
      if(dx&&i%n>=3&&i%n<=10)data[i*4]=DataUtils.toHalfFloat(dx)
      if(i%n>=5&&i%n<=last){
        data[i*4+1]=DataUtils.toHalfFloat(height)
      }
    }
    const t=new DataTexture(data,n,n)
    t.type=HalfFloatType
    t.wrapS=t.wrapT=RepeatWrapping
    t.minFilter=t.magFilter=LinearFilter
    t.needsUpdate=true
    return t
  }
  const flat=map(0),ridge=map(7),fold=map(7,-6),broad=map(14),wall=map(60,0,4)
  // Half-metre texels. The narrow ridge catches taps at 2.16 and 3.05 m.
  // The broad ridge also catches 4.32 and 6.12 m. Trapezoids include half
  // of each boundary interval, then project by 1/cos(solar elevation).
  const thinPath=1.853,broadPath=5.562
  const cases=[
    // label, texture, solar X/Y, receiver range, X offset, visibility, wet metres
    ['thin',ridge,1,.1,0,0,0,thinPath],
    ['opposite',ridge,-1,.1,0,0,1,0],
    ['high',ridge,1,.9,0,0,1,0],
    ['zenith',ridge,0,1,0,0,1,0],
    ['far',ridge,1,.1,250,0,1,0],
    ['repeat',ridge,1,.1,0,-64,0,thinPath],
    ['fold',fold,1,.1,0,0,1,0],
    ['flat',flat,1,.1,0,0,1,0],
    ['broad',broad,1,.1,0,0,0,broadPath],
    ['half fade',broad,1,.1,168,0,.5,broadPath],
    ['saturation',wall,1,.1,0,0,0,12],
  ] as const
  const result=new StorageBufferAttribute(cases.length,2)
  const out=storage(result,'vec2')
  const pass=Fn(()=>{
    const sw=texture(flat)
    cases.forEach(([,map,x,h,r,d],i)=>{
      out.element(i).assign(waveVisibility({uv:vec2(d,0),here:vec3(0),sun:vec3(x,h,0).normalize(),
        range:float(r),swell:sw,chop:texture(map),smp:sw}) as Node<'vec2'>)
    })
  })().compute(1)
  try{
    renderer.compute(pass)
    const values=new Float32Array(await renderer.getArrayBufferAsync(result))
    return cases.map(([label,,,,,,expected,metres],i)=>{
      const visibility=values[2*i],path=values[2*i+1]
      if(!(Math.abs(visibility-expected)<.001&&Math.abs(path-metres)<.01))
        throw Error(`${label}: expected visibility ${expected} and path ${metres} m, got ${visibility} and ${path} m`)
      return {label,visibility,path}
    })
  }finally{
    pass.dispose()
    for(const item of [flat,ridge,fold,broad,wall,result,renderer])item.dispose()
  }
}
