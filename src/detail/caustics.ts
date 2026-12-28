import {
  HalfFloatType,LinearMipmapLinearFilter,RepeatWrapping,StorageBufferAttribute,StorageTexture,
  type Node,type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn,atomicAdd,atomicExchange,float,instanceIndex,storage,texture,textureStore,uint,uvec2,vec2,vec4,wgslFn,
} from 'three/tsl'
import type {createRipples} from './ripples.js'

type Ripples=Pick<ReturnType<typeof createRipples>,'tile'|'slope'>
const planes=[.12,.27,.51,.88]
const unit=1024

// Remove the displacement from propagation through a flat interface.
// This keeps all four receivers aligned along the same incident ray.
// The solver-scale normal is applied on lookup, in world coordinates.
const project=wgslFn(`fn photon(s:vec4f,sun:vec3f)->vec4f{
  let n=normalize(vec3f(s.r,1.,s.g));
  let flat=refract(-sun,vec3f(0.,1.,0.),1./1.333);
  let ray=refract(-sun,n,1./1.333);
  let slope=ray.xz/max(.17,-ray.y);
  let area=saturate(dot(sun,n))/max(.08,n.y*sun.y);
  return vec4f(slope-flat.xz/max(.17,-flat.y),s.b,area);
}`)

/** Refract a regular four-ray bundle per texel. Each ray deposits
 * energy even if its neighbours fold over it. Wrap all four bilinear
 * contributions independently so a focus can cross a tile boundary. */
export function rippleCaustics({tile,slope}:Ripples,sun:Node<'vec3'>,resolution:number){
  // Pool neighbouring photons before they reach the screen. At high
  // resolution sub-centimetre folds crawl through the pixel footprint.
  const size=Math.max(128,Math.round(resolution*.5))
  const rays=size*2
  const map=new StorageTexture(size,size)
  map.type=HalfFloatType
  map.wrapS=map.wrapT=RepeatWrapping
  map.minFilter=LinearMipmapLinearFilter
  map.generateMipmaps=true
  const bins=new StorageBufferAttribute(new Uint32Array(4*size*size),1)
  const flux=storage(bins,'uint').toAtomic()
  const cast=Fn(()=>{
    const i=instanceIndex
    const uv=vec2(i.mod(uint(rays)).toFloat(),i.div(uint(rays)).toFloat()).add(.5).div(rays).toVar()
    // Suppress capillaries that the photon lattice cannot resolve.
    const lod=Math.max(0,Math.log2(.036*slope.width/tile))
    const sample=texture(slope,uv.add(.5/slope.width)).level(float(lod))
    const ray=(project(sample,sun) as Node<'vec4'>).toVar()
    const down=sun.xz.negate().div(sun.y.pow(2).add(1.333**2-1).sqrt())
    const origin=uv.mul(size).sub(.5).add(down.mul(ray.z).mul(size/tile)).toVar()
    for(const [layer,depth] of planes.entries()){
      const p=origin.add(ray.xy.mul(ray.z.add(depth)).mul(size/tile)).div(size).fract().mul(size).toVar()
      const lo=uvec2(p.floor()).mod(uint(size)).toVar()
      const hi=lo.add(uint(1)).mod(uint(size)).toVar()
      const f=p.fract().toVar()
      const deposit=(x:Node<'uint'>,y:Node<'uint'>,w:Node<'float'>)=>{
        const j=y.mul(uint(size)).add(x).add(uint(layer*size*size))
        atomicAdd(flux.element(j),uint(w.mul(ray.w).mul(unit).add(.5)))
      }
      deposit(lo.x,lo.y,f.x.oneMinus().mul(f.y.oneMinus()))
      deposit(hi.x,lo.y,f.x.mul(f.y.oneMinus()))
      deposit(lo.x,hi.y,f.x.oneMinus().mul(f.y))
      deposit(hi.x,hi.y,f.x.mul(f.y))
    }
  })().compute(rays*rays).setName('Focus short waves on four depth planes')
  const resolve=Fn(()=>{
    const i=instanceIndex
    const tap=(layer:number)=>float(atomicExchange(flux.element(i.add(uint(layer*size*size))),uint(0)))
    const energy=vec4(tap(0),tap(1),tap(2),tap(3)).div(4*unit)
    textureStore(map,uvec2(i.mod(uint(size)),i.div(uint(size))),energy).toWriteOnly()
  })().compute(size*size).setName('Resolve shallow light and clear bins')
  const passes=[cast,resolve]
  return {
    map,passes,
    update(renderer:WebGPURenderer){renderer.compute(passes)},
    dispose(){cast.dispose();resolve.dispose();map.dispose();bins.dispose()},
  }
}

export const focusWGSL=`
fn focusAt(flux:vec4f,h:f32)->f32{
  let levels=vec4f(${planes.join(',')});
  let f=saturate((h-levels.xyz)/(levels.yzw-levels.xyz));
  return mix(mix(mix(flux.x,flux.y,f.x),flux.z,f.y),flux.w,f.z);
}`
