import { HalfFloatType, LinearFilter, RepeatWrapping, StorageBufferAttribute, StorageArrayTexture,
  type Node, type WebGPURenderer } from 'three/webgpu'
import { Fn, float, instanceIndex, storage, texture, textureStore, uint, uniform, uvec2, vec2, vec4, wgslFn } from 'three/tsl'
import type { createWaveBands } from './bands.js'

// One metre material cells, periodic with the longest FFT. Horizontal
// orbital displacement is applied once by the water mesh. Only the
// breaking front and wind slip move relative to that parcel.
const advance=wgslFn(`fn spill(q:vec2f,wind:vec3f,dt:f32,old:vec3f,x:vec3f,z:vec3f,
    slopes:texture_2d<f32>,smp:sampler)->vec4f{
  let uv=q/512.+.5/f32(textureDimensions(slopes).x);
  let a=textureSampleLevel(slopes,smp,uv,0.);
  let face=smoothstep(-.11,.21,dot(a.xy,wind.xy));
  let lip=smoothstep(.21,.51,1.-a.z)*(.32+.68*face);
  // A spill accelerates down the forward face. Limit upwind weights
  // to a convex combination even when the caller skips a frame.
  let speed=vec3f(6.5+5.5*face,wind.z,wind.z);
  let dir=abs(wind.xy);
  let c=min(speed*dt,vec3f(1./(dir.x+dir.y)));
  // A strong gale keeps replenishing the raft between breaking fronts.
  // Extend the film lifetime without extending the bright aerated head.
  let loss=mix(.55,.42,smoothstep(.43,.68,wind.z));
  var carried=(old+c*(dir.x*(x-old)+dir.y*(z-old)))*exp(-dt*vec3f(1.64,loss,1.95));
  // Seed a newly visible sea or seek from the surrounding phase.
  // The crest is upwind of the falling water, downwind of spent foam.
  if(dt>.25){
    let step=wind.xy/512.;
    let top=textureSampleLevel(slopes,smp,uv-2.6*step,0.);
    let past=textureSampleLevel(slopes,smp,uv+5.*step,0.);
    let residue=smoothstep(.18,.48,1.-past.z);
    carried=vec3f(.67*face*smoothstep(.21,.51,1.-top.z),.68*residue,.27*residue);
  }
  let head=max(lip,carried.x);
  // Two lifetimes distinguish fresh, optically thick foam from the
  // draining film left on the back of a crest.
  return vec4f(head,max(head,carried.y),lip,max(head,carried.z));
}`)

// The 64 m band carries finer tears between the metre-wide roller cells.
// Work in FFT parcel coordinates. The mesh supplies orbital displacement
// and its strain, leaving only the slower, locally sheared slip to solve.
const drain=wgslFn(`fn drainFilm(q:vec2f,wind:vec3f,dt:f32,old:vec2f,x:vec2f,z:vec2f,
    slopes:texture_2d<f32>,smp:sampler)->vec2f{
  let st=q/64.+.5/f32(textureDimensions(slopes).x);
  let wave=textureSampleLevel(slopes,smp,st,0.);
  let source=smoothstep(.09,.34,1.-wave.z);
  if(dt>.25){return vec2f(max(source,.54*wave.w),source);}
  let face=clamp(dot(wave.xy,wind.xy),-.5,.5);
  let dir=abs(wind.xy);
  let slip=wind.z*(1.+.74*face);
  let c=min(8.*slip*dt,1./(dir.x+dir.y));
  // Upwind spreading broadens the deposit along the wind. Renew it
  // only under compression, then let the dense fraction drain first.
  let carried=old+c*(dir.x*(x-old)+dir.y*(z-old));
  let residual=carried*exp(-dt*vec2f(.88,3.8));
  return mix(residual,vec2f(1.),1.-exp(-source*dt*vec2f(6.,12.)));
}`)

function historyTexture(side:number){
  const field=new StorageArrayTexture(side,side,2)
  field.type=HalfFloatType
  field.wrapS=field.wrapT=RepeatWrapping
  field.minFilter=field.magFilter=LinearFilter
  return field
}

export function createRollers(bands:ReturnType<typeof createWaveBands>,wind:Node<'vec3'>){
  const side=512,count=side*side
  // Share a binding. With reflection and hull wakes the fragment stage
  // already uses all sixteen sampled textures on a default WebGPU device.
  const field=historyTexture(side)
  const short=texture(bands.bands[1].slope)
  const fineA=new StorageBufferAttribute(count,2),fineB=new StorageBufferAttribute(count,2)
  const dt=uniform(0)
  const a=new StorageBufferAttribute(count,4),b=new StorageBufferAttribute(count,4)
  const slopes=texture(bands.bands[0].slope)
  function pass(src:StorageBufferAttribute,dst:StorageBufferAttribute,from:StorageBufferAttribute,to:StorageBufferAttribute){
    const fine=storage(from,'vec2').toReadOnly(),next=storage(to,'vec2')
    const read=storage(src,'vec4').toReadOnly(),write=storage(dst,'vec4')
    return Fn(()=>{
      const i=instanceIndex
      const x=i.mod(uint(side)),z=i.div(uint(side))
      const ahead=(u:Node<'uint'>,dir:Node<'float'>)=>u.add(dir.greaterThan(0).select(uint(side-1),uint(1))).mod(uint(side))
      const left=z.mul(uint(side)).add(ahead(x,wind.x))
      const back=ahead(z,wind.y).mul(uint(side)).add(x)
      const q=vec2(float(x),float(z))
      const info=(advance(q,wind,dt,read.element(i).xyw,read.element(left).xyw,read.element(back).xyw,
        slopes,slopes) as Node<'vec4'>).toVar()
      const detail=(drain(q.mul(.125),wind,dt,fine.element(i),fine.element(left),fine.element(back),
        short,short) as Node<'vec2'>).toVar()
      next.element(i).assign(detail)
      textureStore(field,uvec2(x,z),vec4(detail,0,0)).toWriteOnly().depthNode=uint(1)
      write.element(i).assign(info)
      textureStore(field,uvec2(x,z),info).toWriteOnly().depthNode=uint(0)
    })().compute(count).setName('Carry spilling crests and entrained air')
  }
  const passes=[pass(a,b,fineA,fineB),pass(b,a,fineB,fineA)]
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
      for(const item of [...passes,field,a,b,fineA,fineB])item.dispose()
    },
  }
}
