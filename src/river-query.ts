import { StorageBufferAttribute, Vector4, type Node, type WebGPURenderer } from 'three/webgpu'
import { Fn, If, instanceIndex, storage, uint, uniform, vec2, vec3, vec4, wgslFn } from 'three/tsl'
import { riverLevelWGSL } from './river-surface.js'
import type { SurfaceSample } from './water-sample.js'

export interface RiverQueryPoint {x:number;z:number}
export interface RiverSample extends SurfaceSample {
  depth:number
}
export interface RiverQueryOptions {width:number;height:number;dx:number;capacity?:number}

const level=wgslFn(riverLevelWGSL)
const collect=wgslFn(`fn gatherRiver(
  a:vec4f,b:vec4f,c:vec4f,depths:vec3f,weights:vec4f
)->vec4f{
  let q=a*weights.x+b*weights.y+c*weights.z;
  // Never divide discharge by signed dry-edge clearance.
  return vec4f(q.xy,q.zw/max(.0001,dot(depths,weights.xyz)));
}`)

/** Write the three triangle weights plus the base vertex. A negative index
 * marks a point outside the physical lattice, including the end aprons. */
export function locateRiver(out:Float32Array,offset:number,point:RiverQueryPoint,
    width:number,height:number,dx:number){
  if(!Number.isFinite(point.x)||!Number.isFinite(point.z))throw RangeError('Invalid river location')
  const ex=(width-1)/2,ez=(height-1)/2
  if(Math.abs(point.x)>ex*dx||Math.abs(point.z)>ez*dx){
    out[offset+3]=-1
    return
  }
  const x=Math.min(width-1,Math.max(0,point.x/dx+ex))
  const z=Math.min(height-1,Math.max(0,point.z/dx+ez))
  const i=Math.min(width-2,Math.floor(x)),j=Math.min(height-2,Math.floor(z))
  const u=x-i,v=z-j
  const far=Math.max(0,u+v-1)
  out[offset]=Math.abs(1-u-v)
  out[offset+1]=far>0?1-v:u
  out[offset+2]=far>0?1-u:v
  // Store the selected diagonal side in the half-integer part. All indices
  // and half-integers are exact floats on the supported 2048² grids.
  out[offset+3]=i+j*width+(far>0?.5:0)
}

/** A single non-blocking batch for gameplay. The result describes the
 * submitted tick, not the time at which the Promise resolves. */
export function createRiverQueries(state:StorageBufferAttribute,options:RiverQueryOptions){
  const {width:w,height:h,dx,capacity=64}=options
  if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<2||h<2||w*h>2048**2||
      w*h!==state.count||state.itemSize!==4||!(state.array instanceof Float32Array)||
      !Number.isFinite(Math.fround(dx))||Math.fround(dx)<=0||
      !Number.isInteger(capacity)||capacity<1||capacity>65536)throw RangeError('Invalid river query grid or capacity')
  const input=new StorageBufferAttribute(capacity,4),output=new StorageBufferAttribute(2*capacity,4)
  const coords=storage(input,'vec4').toReadOnly(),field=storage(state,'vec4').toReadOnly()
  const result=storage(output,'vec4'),count=uniform(0,'uint')
  const grid=uniform(new Vector4(w,h,dx,0))
  function at(index:Node<'uint'>){
    const x=index.mod(uint(w)).toFloat(),z=index.div(uint(w)).toFloat()
    const cell=(u:number,v:number)=>field.element(uint(z.add(v).clamp(0,h-1).mul(w).add(x.add(u).clamp(0,w-1))))
    const c=field.element(index)
    // Reuse the six-neighbour wet edge reconstruction from the vertex
    // shader. No procedural foam or wind displacement is fed to physics.
    const surface=level({p:vec2(0),grade:0,grid,c,w:cell(-1,0),e:cell(1,0),
      n:cell(0,-1),s:cell(0,1),ne:cell(1,-1),sw:cell(-1,1)}) as Node<'vec4'>
    return vec4(surface.x,surface.w,c.yz)
  }
  const pass=Fn(()=>{
    const id=instanceIndex
    If(id.lessThan(count),()=>{
      const p=coords.element(id)
      const row=id.mul(uint(2))
      If(p.w.lessThan(0),()=>{
        result.element(row).assign(vec4(0))
        result.element(row.add(uint(1))).assign(vec4(0))
      }).Else(()=>{
        const base=uint(p.w)
        const far=p.w.fract().greaterThan(0)
        const corner=far.select(uint(w+1),uint(0))
        const a=base.add(corner),b=base.add(uint(1)),c=base.add(uint(w))
        const depths=vec3(field.element(a).x,field.element(b).x,field.element(c).x)
        const va=at(a).toVar(),vb=at(b).toVar(),vc=at(c).toVar()
        result.element(row).assign(collect({a:va,b:vb,c:vc,depths,weights:p}) as Node<'vec4'>)
        // Height derivatives of the same visible triangle, in X and Z.
        const hx=far.select(va.x.sub(vc.x),vb.x.sub(va.x)).div(grid.z)
        const hz=far.select(va.x.sub(vb.x),vc.x.sub(va.x)).div(grid.z)
        result.element(row.add(uint(1))).assign(vec4(hx,hz,0,0))
      })
    })
  })().compute(capacity).setName('Sparse river queries')
  let owner:WebGPURenderer|undefined,disposed=false,pending=false
  function release(){pass.dispose();input.dispose();output.dispose()}
  return {
    capacity,
    get pending(){return pending},
    async sample(renderer:WebGPURenderer,points:readonly RiverQueryPoint[]):Promise<(RiverSample|null)[]>{
      if(disposed)throw Error('River queries disposed')
      if(pending)throw Error('River query still pending')
      if(!renderer.hasInitialized()||owner&&renderer!==owner)throw Error('Expected the same initialized renderer')
      const n=points.length
      if(n>capacity)throw RangeError('River query capacity exceeded')
      if(!n)return []
      for(let i=0;i<n;i++)locateRiver(input.array as Float32Array,i*4,points[i],w,h,dx)
      count.value=n
      input.needsUpdate=true
      pending=true
      owner=renderer
      try{
        renderer.compute(pass)
        const rows=new Float32Array(await renderer.getArrayBufferAsync(output,null,0,n*32))
        if(rows.length!==8*n)throw Error('Incomplete river readback')
        return Array.from({length:n},(_,i)=>{
          const k=i*8,x=-rows[k+4],z=-rows[k+5]
          if(!Number.isFinite(rows[k]+rows[k+1]+rows[k+2]+rows[k+3]+x+z))throw Error('Nonfinite river sample')
          if(rows[k+1]<=.018)return null
          const y=1/Math.hypot(x,1,z)
          return {height:rows[k],depth:rows[k+1],velocity:{x:rows[k+2],y:0,z:rows[k+3]},normal:{x:x*y,y,z:z*y}}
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
