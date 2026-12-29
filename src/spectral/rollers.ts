import { HalfFloatType, LinearFilter, RepeatWrapping, StorageBufferAttribute, StorageTexture,
  type Node, type WebGPURenderer } from 'three/webgpu'
import { Fn, float, instanceIndex, storage, texture, textureStore, uint, uniform, uvec2, vec2, wgslFn } from 'three/tsl'
import type { createWaveBands } from './bands.js'

// One metre material cells, periodic with the longest FFT. Horizontal
// orbital displacement is applied once by the water mesh. Only the
// breaking front and wind slip move relative to that parcel.
const advance=wgslFn(`fn spill(q:vec2f,wind:vec3f,dt:f32,old:vec2f,x:vec2f,z:vec2f,
    slopes:texture_2d<f32>,smp:sampler)->vec4f{
  let uv=q/512.+.5/f32(textureDimensions(slopes).x);
  let a=textureSampleLevel(slopes,smp,uv,0.);
  let face=smoothstep(-.11,.21,dot(a.xy,wind.xy));
  let lip=smoothstep(.21,.51,1.-a.z)*(.32+.68*face);
  // A spill accelerates down the forward face. Limit upwind weights
  // to a convex combination even when the caller skips a frame.
  let speed=vec2f(6.5+5.5*face,wind.z);
  let dir=abs(wind.xy);
  let c=min(speed*dt,vec2f(1./(dir.x+dir.y)));
  var carried=(old+c*(dir.x*(x-old)+dir.y*(z-old)))*exp(-dt*vec2f(1.64,.38));
  // Seed a newly visible sea or seek from the surrounding phase.
  // The crest is upwind of the falling water, downwind of spent foam.
  if(dt>.25){
    let step=wind.xy/512.;
    let top=textureSampleLevel(slopes,smp,uv-2.6*step,0.);
    let past=textureSampleLevel(slopes,smp,uv+5.*step,0.);
    carried=vec2f(.67*face*smoothstep(.21,.51,1.-top.z),.68*smoothstep(.18,.48,1.-past.z));
  }
  let head=max(lip,carried.x);
  let air=max(head,carried.y);
  return vec4f(head,air,lip,face);
}`)

export function createRollers(bands:ReturnType<typeof createWaveBands>,wind:Node<'vec3'>){
  const side=512,count=side*side
  const field=new StorageTexture(side,side)
  field.type=HalfFloatType
  field.wrapS=field.wrapT=RepeatWrapping
  field.minFilter=field.magFilter=LinearFilter
  const dt=uniform(0)
  const a=new StorageBufferAttribute(count,2),b=new StorageBufferAttribute(count,2)
  const slopes=texture(bands.bands[0].slope)
  function pass(src:StorageBufferAttribute,dst:StorageBufferAttribute){
    const read=storage(src,'vec2').toReadOnly(),write=storage(dst,'vec2')
    return Fn(()=>{
      const i=instanceIndex
      const x=i.mod(uint(side)),z=i.div(uint(side))
      const ahead=(u:Node<'uint'>,dir:Node<'float'>)=>u.add(dir.greaterThan(0).select(uint(side-1),uint(1))).mod(uint(side))
      const left=read.element(z.mul(uint(side)).add(ahead(x,wind.x)))
      const back=read.element(ahead(z,wind.y).mul(uint(side)).add(x))
      const info=(advance(vec2(float(x),float(z)),wind,dt,read.element(i),left,back,slopes,slopes) as Node<'vec4'>).toVar()
      write.element(i).assign(info.xy)
      textureStore(field,uvec2(x,z),info).toWriteOnly()
    })().compute(count).setName('Carry spilling crests and entrained air')
  }
  const passes=[pass(a,b),pass(b,a)]
  let owner:object|undefined,last:number|undefined,index=0
  return {
    field,
    update(renderer:WebGPURenderer,time:number){
      const backend=renderer.backend??renderer
      if(owner===backend&&last===time)return
      dt.value=backend===owner&&last!==undefined&&time>last?time-last:1
      renderer.compute(passes[index])
      index=1-index
      owner=backend
      last=time
    },
    dispose(){
      for(const item of [...passes,field,a,b])item.dispose()
    },
  }
}
