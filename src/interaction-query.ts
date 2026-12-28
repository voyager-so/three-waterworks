import {StorageBufferAttribute,type Node,type WebGPURenderer} from 'three/webgpu'
import {Fn,If,instanceIndex,mix,storage,uint,uniform,vec4} from 'three/tsl'
import type {InteractionField} from './interaction.js'
import {patchFade,shoreWGSL,type Shoreline} from './shoreline.js'
import type {SurfaceSample} from './water-sample.js'

export interface InteractionQueryOptions {capacity?:number;shoreline?:Shoreline}
export interface InteractionPoint {x:number;z:number}
export interface InteractionSample extends SurfaceSample {
  foam:number
}

/** Add local height, flow and slopes to a sample taken at submission time. */
export function addInteraction(base:SurfaceSample,local:InteractionSample):InteractionSample{
  const a=base.normal,b=local.normal
  const x=a.x/a.y+b.x/b.y,z=a.z/a.y+b.z/b.y
  const y=1/Math.hypot(x,1,z)
  return {height:base.height+local.height,foam:local.foam,normal:{x:x*y,y,z:z*y},
    velocity:{x:base.velocity.x+local.velocity.x,y:base.velocity.y+local.velocity.y,z:base.velocity.z+local.velocity.z}}
}

/** Batched offsets only. Borrow the field, never read its full state back. */
export function createInteractionQueries(pool:InteractionField,options:InteractionQueryOptions={}){
  const {capacity=64}=options
  const shore=options.shoreline&&{...options.shoreline}
  shoreWGSL(shore) // same bounds as the surface
  if(pool.moving&&shore)throw RangeError("Moving wake windows do not support shorelines")
  if(!Number.isInteger(capacity)||capacity<1||capacity>65536)throw RangeError('Invalid interaction query capacity')
  const n=pool.size,k=(n-1)/64
  const input=new StorageBufferAttribute(capacity,4),output=new StorageBufferAttribute(2*capacity,4)
  const coords=storage(input,'vec4').toReadOnly(),field=storage(pool.field,'vec4').toReadOnly()
  const result=storage(output,'vec4'),count=uniform(0,'uint')
  // Each simulation cell stores +X and +Z face velocities. Reconstruct
  // centre flow and dh/dt with the same continuity stencil as the solver.
  function flow(i:Node<'uint'>){
    const c=field.element(i)
    const w=field.element(i.mod(uint(n)).equal(uint(0)).select(i,i.sub(uint(1)))).y
    const s=field.element(i.lessThan(uint(n)).select(i,i.sub(uint(n)))).z
    const dy=c.y.sub(w).add(c.z.sub(s)).mul(-.9*k)
    return vec4(c.y.add(w).mul(.5),dy,c.z.add(s).mul(.5),c.w)
  }
  const pass=Fn(()=>{
    const id=instanceIndex
    If(id.lessThan(count),()=>{
      const p=coords.element(id),u=p.x,v=p.y
      const a=uint(p.z),b=a.add(uint(1)),c=a.add(uint(n)),d=c.add(uint(1))
      const h0=field.element(a).x,h1=field.element(b).x,h2=field.element(c).x,h3=field.element(d).x
      const h=mix(mix(h0,h1,u),mix(h2,h3,u),v)
      const dx=mix(h1.sub(h0),h3.sub(h2),v).mul(k)
      const dz=mix(h2.sub(h0),h3.sub(h1),u).mul(k)
      const start=id.mul(uint(2))
      result.element(start).assign(vec4(h,dx,dz,0))
      result.element(start.add(uint(1))).assign(mix(mix(flow(a),flow(b),u),mix(flow(c),flow(d),u),v))
    })
  })().compute(capacity).setName('Sparse interaction queries')
  let owner:WebGPURenderer|undefined,pending=false,disposed=false
  function release(){pass.dispose();input.dispose();output.dispose()}
  return {
    capacity,
    get pending(){return pending},
    async sample(renderer:WebGPURenderer,points:readonly InteractionPoint[]):Promise<InteractionSample[]>{
      if(disposed)throw Error('Interaction queries disposed')
      if(pending)throw Error('Interaction query still pending')
      if(!renderer.hasInitialized()||owner&&owner!==renderer)throw Error('Expected the same initialized renderer')
      const length=points.length
      if(length>capacity)throw RangeError('Interaction query capacity exceeded')
      if(!length)return []
      const origin=pool.origin.value,focus=pool.focus?.value??origin
      const fades=Array.from(points,({x,z},j)=>{
        if(!Number.isFinite(x)||!Number.isFinite(z))throw RangeError('Invalid interaction point')
        const gx=Math.max(0,Math.min(n-1,(x-origin.x+32)*k))
        const gz=Math.max(0,Math.min(n-1,(z-origin.y+32)*k))
        const a=Math.min(n-2,Math.floor(gx)),b=Math.min(n-2,Math.floor(gz))
        input.setXYZW(j,gx-a,gz-b,a+b*n,0)
        return pool.moving?patchFade(x-focus.x,z-focus.y,23,28):patchFade(x,z,28,32,shore)
      })
      count.value=length
      input.needsUpdate=true
      pending=true
      owner=renderer
      try{
        renderer.compute(pass)
        const rows=new Float32Array(await renderer.getArrayBufferAsync(output,null,0,length*32))
        if(rows.length!==8*length||!rows.every(Number.isFinite))throw Error('Invalid interaction readback')
        return fades.map(({scale,dx,dz},j)=>{
          const i=8*j,h=rows[i]
          const x=-rows[i+1]*scale-h*dx,z=-rows[i+2]*scale-h*dz
          const y=1/Math.hypot(x,1,z)
          return {height:h*scale,normal:{x:x*y,y,z:z*y},foam:rows[i+7]*scale,
            velocity:{x:rows[i+4]*scale,y:rows[i+5]*scale,z:rows[i+6]*scale}}
        })
      }finally{
        pending=false
        if(disposed)release()
      }
    },
    dispose(){
      if(disposed)return
      disposed=true
      if(!pending)release()
    },
  }
}
