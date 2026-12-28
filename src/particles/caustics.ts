import {
  HalfFloatType, LinearFilter, StorageBufferAttribute, StorageTexture, Vector3, Vector4,
  type Node, type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, If, Loop, atomicAdd, atomicExchange, atomicMax, float, floor, fract, instanceIndex, storage,
  texture, textureStore, uint, uniform, uvec2, vec2, vec4, wgslFn,
} from 'three/tsl'
import {sunDirection,type WaterLightingOptions} from '../lighting.js'

export interface ParticleCausticsOptions {
  /** Default direction for update. This projector returns relative flux. */
  lighting?:WaterLightingOptions
  spacing:number
  /** Axis-aligned illuminated region in metres, with its floor at min[1]. */
  min:readonly [number,number,number]
  max:readonly [number,number,number]
}

const slopeLimit=.65
const pathUnits=1024
const energyUnits=1024

// Each texel labels a ray by its unrefracted intercept on the floor. In
// those coordinates sunlight has uniform flux even across a tilted surface.
const chord=wgslFn(`fn particleChord(
  delta:vec2f,h:f32,r:f32,spacing:f32,sun:vec3f
)->vec2f{
  let along=dot(delta,sun.xz);
  let h2=r*r-dot(delta,delta)+along*along;
  if(h2<=0.){return vec2f(0.);}
  let top=h+sun.y*(sqrt(h2)-along);
  // The projected compact kernel integrates to one rest volume on the
  // plane perpendicular to the incident ray. Reduce mass at sparse tips.
  let k=h2/(r*r);
  let mass=k*k*k*(4./(3.14159265*1.21*1.21))*(r/(1.21*spacing));
  return vec2f(max(0.,top),mass);
}`)

const weight=wgslFn(`fn photonWeight(centre:f32,h:f32,t:f32,spacing:f32)->f32{
  let delta=abs(centre-h)/spacing;
  return select(0.,exp(-.5*t*t)*(1.-smoothstep(1.,3.4,delta)),h>0.);
}`)

// Height derivatives refer to the oblique incident lattice. Reconstruct
// the world normal with the shear term so tilted sunlight does not shift
// or invent folds on a flat surface.
const project=wgslFn(`fn bentPhoton(
  heights:vec4f,uv:vec2f,cell:f32,sun:vec3f,path:f32,spacing:f32
)->vec3f{
  let h=mix(mix(heights.x,heights.y,uv.x),mix(heights.z,heights.w,uv.x),uv.y);
  let grad=vec2f(mix(heights.y-heights.x,heights.w-heights.z,uv.y),
     mix(heights.z-heights.x,heights.w-heights.y,uv.x))/cell;
  let shear=sun.xz/sun.y;
  let normal=normalize(vec3f(-grad.x,1.+dot(grad,shear),-grad.y));
  let transmitted=refract(-sun,normal,1./1.333);
  let bend=shear+transmitted.xz/max(.24,-transmitted.y);
  let travel=min(h,path*sun.y+spacing);
  let cosine=saturate(dot(sun,normal));
  let power=exp(-.255*path)*.98*(1.-pow(1.-cosine,5.));
  return vec3f(bend*(travel/cell),power);
}`)

const receiver=wgslFn(`fn particleReceiver(
  p:vec3f,flux:f32,lo:vec3f,hi:vec3f,gain:f32
)->f32{
  let edge=min(p.xz-lo.xz,hi.xz-p.xz);
  let area=smoothstep(0.,.04,min(edge.x,edge.y));
  let plane=1.-smoothstep(.035,.12,abs(p.y-lo.y));
  return mix(1.,flux,area*plane*gain);
}`)

/** Directional underwater illumination on a horizontal floor. Call after
 * the particle solver, before drawing receivers. Positions are borrowed.
 * sample() returns a multiplier for the direct term, neutral outside the
 * footprint. The source direction points toward an overhead light. */
export function createParticleCaustics(positions:StorageBufferAttribute,options:ParticleCausticsOptions){
  const {spacing,min,max}=options
  if(!Number.isFinite(spacing)||spacing<.001||spacing>100||
    min.length!==3||max.length!==3||![...min,...max].every(Number.isFinite)||
    !max.every((x,i)=>x>min[i]&&x-min[i]<1e4))throw RangeError('Invalid caustic bounds or spacing')
  if(positions.itemSize!==4||!(positions.array instanceof Float32Array)||
    !Number.isSafeInteger(positions.count)||positions.count<1||positions.count>1048576)
    throw RangeError('Expected packed float32 vec4 particles')
  const pad=(max[1]-min[1])*slopeLimit+2*spacing
  const width=max[0]-min[0]+2*pad,depth=max[2]-min[2]+2*pad
  const cell=Math.max(spacing*.425,width/256,depth/256)
  const nx=Math.ceil(width/cell),nz=Math.ceil(depth/cell),count=nx*nz
  const lo=uniform(new Vector3(...min)),hi=uniform(new Vector3(...max))
  const grid=uniform(new Vector4(min[0]-pad,min[2]-pad,cell,spacing))
  const sun=uniform(new Vector3(0,1,0)),gain=uniform(0)
  const shared=new Vector3(),target=new Vector3()
  const bins=new StorageBufferAttribute(new Uint32Array(2*count),1)
  const energy=new StorageBufferAttribute(new Uint32Array(count),1)
  const a=new StorageBufferAttribute(count,2),b=new StorageBufferAttribute(count,2)
  const hit=storage(bins,'uint').toAtomic()
  const photons=storage(energy,'uint').toAtomic()
  const water=storage(positions,'vec4').toReadOnly()
  const map=new StorageTexture(nx,nz)
  map.type=HalfFloatType
  map.magFilter=map.minFilter=LinearFilter
  const i=instanceIndex
  const tile=vec2(float(i.mod(uint(nx))),float(i.div(uint(nx))))
  const index=(q:Node<'vec2'>)=>uint(q.y.mul(nx).add(q.x))
  const bounds=vec2(nx-1,nz-1)
  const reach=Math.floor(1.21*spacing*Math.hypot(1,slopeLimit)/cell+.5)
  const side=2*reach+1
  const raster=Fn(()=>{
    const p=water.element(i).toVar()
    const height=p.y.sub(lo.y).toVar()
    const radius=p.w.smoothstep(.418,.80).mul(.82).add(.39).mul(spacing).toVar()
    const centre=p.xz.sub(sun.xz.div(sun.y).mul(height)).sub(grid.xy).div(cell).sub(.5).toVar()
    const base=floor(centre.add(.5)).sub(reach).toVar()
    Loop(side*side,({i:k})=>{
      const q=base.add(vec2(float(k.mod(side)),float(k.div(side)))).toVar()
      const delta=q.sub(centre).mul(cell)
      const ray=(chord({delta,h:height,r:radius,spacing,sun}) as Node<'vec2'>).toVar()
      If(ray.x.greaterThan(0).and(q.x.greaterThanEqual(0)).and(q.x.lessThan(nx))
        .and(q.y.greaterThanEqual(0)).and(q.y.lessThan(nz)),()=>{
        const j=index(q).mul(uint(2)).toVar()
        atomicMax(hit.element(j),uint(ray.x.mul(65536)))
        atomicAdd(hit.element(j.add(uint(1))),uint(ray.y.mul(pathUnits).add(.5)))
      })
    })
  })().compute(positions.count).setName('Intersect particles with sunlight')
  const decoded=storage(a,'vec2')
  const unpack=Fn(()=>{
    const j=i.mul(uint(2))
    const top=float(atomicExchange(hit.element(j),uint(0))).div(65536)
    const path=float(atomicExchange(hit.element(j.add(uint(1))),uint(0))).mul(spacing/pathUnits)
    decoded.element(i).assign(vec2(top,path))
  })().compute(count).setName('Resolve particle height and optical thickness')
  function smooth(src:StorageBufferAttribute,dst:StorageBufferAttribute,vertical:boolean){
    const from=storage(src,'vec2').toReadOnly(),to=storage(dst,'vec2')
    const sigma=Math.max(1.,spacing*.78/cell)
    const taps=Math.ceil(2.5*sigma)
    const axis=vertical?vec2(0,1):vec2(1,0)
    return Fn(()=>{
      const centre=from.element(i).toVar(),sum=vec2(0).toVar(),total=float(0).toVar()
      If(centre.x.greaterThan(0),()=>{
        Loop(2*taps+1,({i:k})=>{
          const d=float(k).sub(taps)
          const neighbor=from.element(index(tile.add(axis.mul(d)).clamp(vec2(0),bounds))).toVar()
          const w=(weight({centre:centre.x,h:neighbor.x,t:d.div(sigma),spacing}) as Node<'float'>).toVar()
          sum.addAssign(neighbor.mul(w))
          total.addAssign(w)
        })
      })
      to.element(i).assign(sum.div(total.max(.001)))
    })().compute(count).setName('Smooth particle light surface '+(vertical?'Z':'X'))
  }
  const field=storage(a,'vec2').toReadOnly()
  const wet=(path:Node<'float'>)=>path.div(spacing).smoothstep(.06,.88)
  const cast=Fn(()=>{
    const centre=field.element(i).toVar()
    If(centre.y.greaterThan(.06*spacing),()=>{
      const height=(x:number,y:number)=>field.element(index(tile.add(vec2(x,y)).min(bounds))).x
      const h=vec4(centre.x,height(1,0),height(0,1),height(1,1)).toVar()
      Loop(4,({i:k})=>{
        const uv=vec2(float(k.mod(2)),float(k.div(2))).mul(.5).add(.25)
        const ray=(project({heights:h,uv,cell,sun,path:centre.y,spacing}) as Node<'vec3'>).toVar()
        const pos=tile.add(uv).sub(.5).add(ray.xy).clamp(vec2(0),vec2(nx-1.001,nz-1.001)).toVar()
        const base=index(floor(pos)).toVar()
        const f=fract(pos)
        const flux=ray.z.mul(wet(centre.y)).mul(energyUnits/4).toVar()
        function add(offset:number,w:Node<'float'>){
          atomicAdd(photons.element(base.add(uint(offset))),uint(flux.mul(w).add(.5)))
        }
        add(0,f.x.oneMinus().mul(f.y.oneMinus()))
        add(1,f.x.mul(f.y.oneMinus()))
        add(nx,f.x.oneMinus().mul(f.y))
        add(nx+1,f.x.mul(f.y))
      })
    })
  })().compute(count).setName('Refract sunlight onto the floor')
  const resolve=Fn(()=>{
    const energy=float(atomicExchange(photons.element(i),uint(0))).div(energyUnits)
    const direct=wet(field.element(i).y).oneMinus()
    const light=energy.add(direct).min(3.8).mul(.86).add(.14)
    textureStore(map,uvec2(i.mod(uint(nx)),i.div(uint(nx))),vec4(light,0,0,1)).toWriteOnly()
  })().compute(count).setName('Resolve particle floor caustics')
  const passes=[raster,unpack,smooth(a,b,false),smooth(b,a,true),cast,resolve]
  let disposed=false,time=0
  return {
    sample(p:Node<'vec3'>){
      if(disposed)throw Error('Particle caustics disposed')
      const uv=p.xz.sub(grid.xy).div(vec2(nx*cell,nz*cell))
      const flux=texture(map,uv).level(float(0)).x
      return receiver({p,flux,lo,hi,gain}) as Node<'float'>
    },
    get time(){return time},
    update(renderer:WebGPURenderer,t:number,{direction}:{direction?:Vector3}={}){
      if(!Number.isFinite(t))throw RangeError('Invalid particle caustics time')
      if(disposed)throw Error('Particle caustics disposed')
      if(!renderer.hasInitialized())throw Error('Initialize renderer before particle caustics')
      if(!direction&&options.lighting?.sun)direction=sunDirection(options.lighting.sun,shared,target)
      if(!direction)throw RangeError('Expected a sun direction or shared sun')
      const length=direction.length()
      if(!(length>0&&Number.isFinite(length)))throw RangeError('Invalid light direction')
      const y=direction.y/length
      gain.value=Math.min(1,Math.max(0,(y-.18)/.47))
      if(gain.value===0){time=t;return}
      const offset=Math.hypot(direction.x,direction.z)/slopeLimit
      sun.value.set(direction.x,Math.max(direction.y,offset),direction.z).normalize()
      renderer.compute(passes)
      time=t
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const pass of passes)pass.dispose()
      for(const resource of [map,bins,energy,a,b])resource.dispose()
    },
  }
}
