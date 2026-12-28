import {
  HalfFloatType, LinearMipmapLinearFilter, RepeatWrapping, StorageBufferAttribute, StorageTexture,
  type Node, type WebGPURenderer,
} from 'three/webgpu'
import { Fn, instanceIndex, storage, textureStore, uint, uniform, uvec2, vec4, wgslFn } from 'three/tsl'
import { createInverseFFT, type FFTSize } from '../spectral/ifft.js'
import { seedSpectrum } from '../spectral/spectrum.js'

export interface RippleOptions {
  /** Period in metres. For 2 cm waves use at most 1 cm per texel. */
  tile:number
  /** Upper wavelength cutoff in metres, exclusive. Defaults to 2. */
  maxWavelength?:number
  size:FFTSize
  /** Speed in m/s and direction in radians from +X toward +Z. */
  windSpeed:number
  direction:number
}

// One pair of complex transforms. The first is -dh/dx + i(-dh/dz),
// the second is the real surface height. The IFFT divides by size².
const evolve=wgslFn(`fn rippleModes(c:vec4f,k:vec4f,t:f32,gain:f32)->vec4f{
  let a=t*k.z;
  let r=normalize(vec2f(cos(a),sin(a)));
  let h=gain*((c.xy+c.zw)*r.x+(c.yx-c.wz)*vec2f(1.,-1.)*r.y);
  return vec4f(k.x*h.y+k.y*h.x,k.y*h.y-k.x*h.x,h);
}`)

export function rippleRms(windSpeed:number){
  return .115*(1-Math.exp(-windSpeed/6))
}

type LayerOptions=RippleOptions & {fetch?:number;minWavelength?:number}

function layer({tile,size,windSpeed,direction,maxWavelength=2,fetch,minWavelength=.02}:LayerOptions,
    data:StorageBufferAttribute,time:Node<'float'>){
  if(!Number.isFinite(tile)||tile<=.02||!(maxWavelength>.02&&maxWavelength<=2)||
    !Number.isFinite(windSpeed)||windSpeed<0||!Number.isFinite(direction))throw RangeError('Invalid ripple parameters')
  // Standalone tiles use a prescribed RMS. With an offshore fetch,
  // keep the integral over just this tile’s wavenumber interval.
  const {coefficients,dispersion}=seedSpectrum({size,length:tile,windSpeed:Math.max(1,windSpeed),
    direction,seed:Math.round(tile*10007)>>>0,fetch:fetch??10000,minWavelength,maxWavelength},fetch!==undefined)
  let energy=0
  for(let i=0;i<coefficients.length;i+=4){
    energy+=2*(coefficients[i]**2+coefficients[i+1]**2)*(dispersion[i]**2+dispersion[i+1]**2)
  }
  const rms=fetch===undefined?rippleRms(windSpeed):Math.sqrt(energy)
  const count=size*size
  const gain=uniform(energy>1e-12?count*rms/Math.sqrt(energy):0)
  const seed=new StorageBufferAttribute(coefficients,4),modes=new StorageBufferAttribute(dispersion,4)
  const c=storage(seed,'vec4').toReadOnly(),k=storage(modes,'vec4').toReadOnly()
  const out=storage(data,'vec4')
  const write=Fn(()=>{
    const i=instanceIndex
    out.element(i).assign(evolve(c.element(i),k.element(i),time,gain) as Node<'vec4'>)
  })().compute(count).setName('Ripple evolution')
  const slope=new StorageTexture(size,size)
  slope.type=HalfFloatType
  slope.wrapS=slope.wrapT=RepeatWrapping
  slope.minFilter=LinearMipmapLinearFilter
  slope.generateMipmaps=true
  const input=storage(data,'vec4').toReadOnly()
  const resolve=Fn(()=>{
    const p=uvec2(instanceIndex.mod(uint(size)),instanceIndex.div(uint(size)))
    const v=input.element(instanceIndex).toVar()
    textureStore(slope,p,vec4(v.xyz,v.xy.dot(v.xy))).toWriteOnly()
  })().compute(count).setName('Ripple slope moments')
  return {
    slope,tile,write,resolve,energy:rms*rms,
    dispose(){
      write.dispose()
      resolve.dispose()
      for(const resource of [seed,modes,slope])resource.dispose()
    },
  }
}

// Each resolve consumes the entire transform before the next evolution
// overwrites it. Only the sampled slope textures need separate lifetimes.
export function rippleSet(size:FFTSize,options:Omit<LayerOptions,'size'>[]){
  if(![128,256,512].includes(size))throw RangeError('Invalid ripple parameters')
  const time=uniform(0)
  const data=new StorageBufferAttribute(size*size,4)
  const fft=createInverseFFT(size,data)
  const maps=options.map(params=>layer({...params,size},data,time))
  const passes=maps.flatMap(({write,resolve})=>[write,...fft.passes,resolve])
  let disposed=false,owner:object|undefined
  return {
    maps,
    update(renderer:WebGPURenderer,t:number){
      if(disposed)throw Error('Ripples disposed')
      if(!Number.isFinite(t))throw RangeError('Invalid ripple time')
      const backend=renderer.backend??renderer
      if(owner===backend&&time.value===t)return
      owner=undefined
      time.value=t
      renderer.compute(passes)
      owner=backend
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const map of maps)map.dispose()
      fft.dispose()
      data.dispose()
    },
  }
}

/** Periodic gravity-capillary detail. Sample at xz/tile + .5/size.
 * RG are normal slopes (normalize(vec3(s.r,1,s.g))), B is height in
 * metres, A the second slope moment. At any filtered level the lost
 * variance is max(0, s.a - dot(s.rg,s.rg)). */
export function createRipples({size,...options}:RippleOptions){
  const {maps:[{slope,tile}],update,dispose}=rippleSet(size,[options])
  return {slope,tile,update,dispose}
}
