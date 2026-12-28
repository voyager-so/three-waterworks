import {
  StorageBufferAttribute, HalfFloatType, LinearMipmapLinearFilter, RepeatWrapping, StorageTexture,
  type Node, type WebGPURenderer,
} from 'three/webgpu'
import { Fn, instanceIndex, storage, textureStore, uint, uniform, uvec2, vec4, wgslFn } from 'three/tsl'
import { createInverseFFT, type FFTSize } from './ifft.js'
import { createSpectrumDispatch, makeSpectrum, type SpectrumOptions } from './spectrum.js'

export interface SeaState extends Omit<SpectrumOptions,'size'|'length'|'minWavelength'|'maxWavelength'>{
  size?:FFTSize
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
// History travels with the displaced surface, in material coordinates.
const resolve=wgslFn(`fn resolveBand(a:vec4f,b:vec4f,age:f32,dt:f32)->vec4f{
  let x=1.+b.y;
  let z=1.+b.w;
  let jac=x*z-b.z*b.z;
  let fold=1.-smoothstep(.56,.855,jac);
  let cap=max(age*exp(-dt*.89),fold);
  let normal=vec2f(b.z*b.x-z*a.w,b.z*a.w-x*b.x);
  return vec4f(normal/max(.36,jac),jac,cap);
}`)

function createBand(options:SpectrumOptions & {size:FFTSize},scratch:StorageBufferAttribute,invalidate:(retired?:boolean)=>void){
  const spectrum=makeSpectrum(options)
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
  const jobs=[512,64,8].map((length,i)=>createBand({
    ...options,size,length,seed:((seed>>>0)+1013*i)>>>0,
    minWavelength:i===2?0:length/64,maxWavelength:i===0?Infinity:length/8,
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
