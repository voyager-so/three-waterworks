import {
  StorageBufferAttribute, HalfFloatType, LinearMipmapLinearFilter, RepeatWrapping, StorageTexture,
  type Node, type WebGPURenderer,
} from 'three/webgpu'
import { Fn, instanceIndex, storage, textureStore, uint, uniform, uvec2, vec4, wgslFn } from 'three/tsl'
import { createInverseFFT, type FFTSize } from './ifft.js'
import { createSpectrumDispatch, makeSpectrum, seedSpectrum, type SpectrumOptions } from './spectrum.js'

export interface SeaState extends Omit<SpectrumOptions,'size'|'length'|'minWavelength'|'maxWavelength'>{
  size?:FFTSize
  /** Long waves from a second wind field. Direction in radians, speed in m/s, fetch in metres. */
  swell?:{direction:number;windSpeed:number;fetch:number}
}

function makeMap(n:number){
  const map=new StorageTexture(n,n)
  map.wrapS=map.wrapT=RepeatWrapping
  map.type=HalfFloatType
  map.generateMipmaps=true
  map.minFilter=LinearMipmapLinearFilter
  return map
}

// B carries slope Z, dDx/dx, dDx/dz, dDz/dz. Use the exact cofactor
// normal until a crest starts to fold, then bound its horizontal slope.
// Store residue on a material parcel q, whose horizontal position is
// q + D(q,t). Its transport velocity is exactly dD/dt, even across a
// periodic boundary. No screen projection or resampling between steps.
const resolve=wgslFn(`fn resolveBand(a:vec4f,b:vec4f,age:f32,dt:f32)->vec4f{
  let x=1.+b.y;
  let z=1.+b.w;
  let jac=x*z-b.z*b.z;
  // A fold starts when the smaller principal stretch crosses zero.
  // Retain the approach to folding so sub-grid breakers leave a trail.
  let stretch=.5*(x+z-length(vec2f(x-z,2.*b.z)));
  let fold=1.-smoothstep(.57,.833,stretch);
  let cap=max(age*exp(-dt*.74),fold);
  let normal=vec2f(b.z*b.x-z*a.w,b.z*a.w-x*b.x);
  return vec4f(normal/max(.36,jac),jac,cap);
}`)

function createBand(options:SpectrumOptions & {size:FFTSize;unified:boolean;swell?:SeaState['swell']},scratch:StorageBufferAttribute,invalidate:(retired?:boolean)=>void){
  const spectrum=seedSpectrum(options,options.unified)
  // Independently phased remote sea. Only long waves survive the
  // journey. The two systems share depth, dispersion and displacement
  // scale, so their complex amplitudes add before evolution and probing.
  if(options.swell&&options.length===512){
    const {direction,windSpeed,fetch}=options.swell
    if(![direction,windSpeed,fetch].every(Number.isFinite))throw RangeError('Invalid swell parameters')
    const remote=makeSpectrum({...options,direction,windSpeed,fetch,
      minWavelength:32,seed:((options.seed??1)^0x61c88647)>>>0})
    for(let i=0;i<spectrum.coefficients.length;i++)spectrum.coefficients[i]+=remote.coefficients[i]
    spectrum.variance+=remote.variance
  }
  const modes=createSpectrumDispatch(spectrum)
  const n=options.size
  const first=createInverseFFT(n,modes.a,modes.a,scratch)
  const second=createInverseFFT(n,modes.b,modes.b,scratch)
  const shape=makeMap(n),slope=makeMap(n)
  const memory=new StorageBufferAttribute(n*n,1)
  const a=storage(modes.a,'vec4').toReadOnly(),b=storage(modes.b,'vec4').toReadOnly()
  const foam=storage(memory,'float')
  const dt=uniform(0)
  const pack=Fn(()=>{
    const i=instanceIndex
    const p=uvec2(i.mod(uint(n)),i.div(uint(n)))
    const wave=a.element(i).toVar()
    const info=(resolve(wave,b.element(i),foam.element(i),dt) as Node<'vec4'>).toVar()
    foam.element(i).assign(info.w)
    textureStore(shape,p,vec4(wave.y,wave.x,wave.z,info.z)).toWriteOnly()
    textureStore(slope,p,info).toWriteOnly()
  })().compute(n*n).setName('Resolve ocean displacement and normal')
  const passes=[modes.pass,...first.passes,...second.passes,pack]
  let disposed=false
  function prepare(time:number,elapsed:number){
    if(disposed)throw Error('Wave band disposed')
    if(!Number.isFinite(elapsed)||elapsed<0)throw RangeError('Invalid ocean elapsed time')
    modes.prepare(time)
    dt.value=elapsed
  }
  const band={
    shape,slope,spectrum,size:n,length:spectrum.length,variance:spectrum.variance,
    update(renderer:WebGPURenderer,time:number,{elapsed=0}:{elapsed?:number}={}){
      prepare(time,elapsed)
      // A standalone update invalidates the aggregate timestamp and history.
      invalidate()
      renderer.compute(passes)
    },
    dispose(){
      if(disposed)return
      disposed=true
      invalidate(true)
      pack.dispose()
      first.dispose()
      second.dispose()
      modes.dispose()
      memory.dispose()
      shape.dispose()
      slope.dispose()
    },
  }
  return {band,prepare,passes}
}

export function createWaveBands(options:SeaState={}){
  return waveBands(options,false)
}

export function waveBands(options:SeaState,unified:boolean){
  const {size=256,seed=1}=options
  if(![128,256,512].includes(size))throw RangeError('Unsupported FFT size')
  if(!Number.isSafeInteger(seed))throw RangeError('Invalid spectrum seed')
  let last:number|undefined,owner:object|undefined,disposed=false,retired=false
  function invalidate(released=false){
    last=undefined
    owner=undefined
    if(released)retired=true
  }
  // Six sequential row/column pairs, none interleaved. A single temporary
  // survives until the aggregate is disposed, even when one band retires.
  const scratch=new StorageBufferAttribute(size*size,4)
  // Concentrate horizontal motion at long-wave crests in a gale.
  // Keep geometry, normals and the CPU probe on the same dispersion.
  const steepness=unified?Math.min(1,Math.max(0,((options.windSpeed??10)-12)/9)):0
  // At short fetch the gravity peak approaches the Nyquist edge of
  // the swell lattice. Move the handoff toward the finer 64 m grid.
  const handoff=8+8*steepness*Math.max(0,1-(options.fetch??100000)/16000)
  const jobs=[512,64,8].map((length,i)=>createBand({
    ...options,unified,size,length,
    choppiness:(options.choppiness??1.1)*(1+(i===0?.38:0)*steepness),
    seed:((seed>>>0)+1013*i)>>>0,
    minWavelength:[handoff,1,unified?.24:0][i],maxWavelength:[Infinity,handoff,1][i],
  },scratch,invalidate))
  const bands=jobs.map(job=>job.band)
  // One compute pass. Each dispatch has its own WebGPU usage scope.
  // Sample maps only after submission: Three generates their mip chains
  // on first read, in separate render passes.
  const passes=jobs.flatMap(job=>job.passes)
  return {
    bands,
    get time(){return last??0},
    significantHeight:4*Math.sqrt(bands.reduce((sum,b)=>sum+b.variance,0)),
    update(renderer:WebGPURenderer,t:number){
      if(disposed)throw Error('Wave bands disposed')
      if(retired)throw Error('A wave band has been disposed')
      if(!Number.isFinite(t))throw RangeError('Invalid ocean time')
      // Distinct backends own distinct texture contents. Renderer wrappers
      // can share one backend when collecting per-dispatch diagnostics.
      const target=renderer.backend??renderer
      if(owner!==target)invalidate()
      if(t===last)return
      const elapsed=last===undefined||t<last?100:t-last
      for(const job of jobs)job.prepare(t,elapsed)
      invalidate()
      renderer.compute(passes)
      owner=target
      last=t
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const job of jobs)job.band.dispose()
      scratch.dispose()
    },
  }
}
