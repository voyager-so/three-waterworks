import { Vector2, type Node, type StorageBufferAttribute, type WebGPURenderer } from 'three/webgpu'
import { Fn, instanceIndex, storage, uniform, uint, vec4, wgslFn } from 'three/tsl'

// Return a sentinel outside the buffer rather than wrapping the flattened
// index into an adjacent row. Clamp the load even for discarded lanes.
const previousCell=wgslFn(`fn previousWakeCell(i:u32,n:u32,delta:vec2f)->u32{
  let p=vec2i(vec2u(i%n,i/n))+vec2i(delta);
  if(any(p<vec2i(0))||any(p>=vec2i(i32(n)))){return n*n;}
  return u32(p.x)+u32(p.y)*n;
}`)

/** Shift whole cells through the solver's scratch arrays. Separate gathers
 * and publishes preserve the identity of every public storage binding. */
export function createWakeWindow(size:number,field:StorageBufferAttribute,scratch:StorageBufferAttribute,
    history?:StorageBufferAttribute,foamScratch?:StorageBufferAttribute){
  const origin=uniform(new Vector2())
  const focus=uniform(new Vector2())
  const delta=uniform(new Vector2())
  const count=size*size
  const buffers=[[field,scratch]]
  if(history&&foamScratch)buffers.push([history,foamScratch])
  const gather=Fn(()=>{
    const src=(previousCell(instanceIndex,uint(size),delta) as Node<'uint'>).toVar()
    for(const [live,tmp] of buffers){
      const sample=storage(live,'vec4').toReadOnly().element(src.lessThan(uint(count)).select(src,uint(0)))
      storage(tmp,'vec4').element(instanceIndex).assign(src.lessThan(uint(count)).select(sample,vec4(0)))
    }
  })().compute(count).setName('Gather wake overlap')
  const publish=Fn(()=>{
    for(const [live,tmp] of buffers){
      storage(live,'vec4').element(instanceIndex).assign(storage(tmp,'vec4').toReadOnly().element(instanceIndex))
    }
  })().compute(count).setName('Publish wake window')
  const passes=[gather,publish]
  const dx=64/(size-1)
  const chunk=Math.max(1,Math.round((size-1)/32))
  const center=(p:number,cell:number)=>Math.abs(p-cell*dx)<3?cell:Math.round(p/(chunk*dx))*chunk
  const limit=(shift:number)=>Math.max(-size,Math.min(size,shift))
  let ix=0,iz=0,owner:WebGPURenderer|undefined
  function check(renderer:WebGPURenderer){
    if(!renderer.hasInitialized())throw Error('Initialize the renderer before moving or stepping a wake window')
    if(owner&&owner!==renderer)throw Error('Wake window belongs to another renderer')
    owner=renderer
  }
  return {
    origin,focus,check,
    follow(renderer:WebGPURenderer,x:number,z:number){
      // Beyond this guard a float32 position loses subcell precision.
      if(!(Math.max(Math.abs(x),Math.abs(z))<=dx*2**22))throw RangeError('Invalid wake tracking position')
      check(renderer)
      const nx=center(x,ix),nz=center(z,iz)
      const moved=nx!==ix||nz!==iz
      if(moved){
        delta.value.set(limit(nx-ix),limit(nz-iz))
        renderer.compute(passes)
        ix=nx
        iz=nz
        origin.value.set(ix*dx,iz*dx)
      }
      focus.value.set(x,z)
      return moved
    },
    dispose(){for(const pass of passes)pass.dispose()},
  }
}
