import {Vector4,type WebGPURenderer,type StorageBufferAttribute,type Node} from 'three/webgpu'
import {Fn,If,instanceIndex,storage,uniform,uint,vec2,vec3,wgslFn} from 'three/tsl'
import {riverLayout} from './river-layout.js'

/** Elliptical horizontal sections of a rigid object. Local +Z points forward.
 * All dimensions are full extents in metres. bottom is relative to pose.y. */
export interface DragSection {x:number;z:number;bottom:number;width:number;length:number}
export interface DragPose {
  x:number;y:number;z:number;heading:number
  vx:number;vz:number;turnRate?:number
}
export interface DragOptions {width:number;height:number;dx:number;sections:readonly DragSection[]}

const push=wgslFn(`fn dragSection(
  p:vec2f,c:vec4f,pose:vec4f,v:vec4f,shape:vec4f,bottom:f32,dx:f32
)->vec3f{
  let depth=c.x;
  let submerged=saturate((depth+c.w-pose.w-bottom)/max(.02,depth));
  let fwd=vec2f(sin(pose.z),cos(pose.z));
  let side=vec2f(fwd.y,-fwd.x);
  let rel=p-pose.xy;
  let q=vec2f(dot(rel,side),dot(rel,fwd))-shape.xy;
  let r=.5*shape.zw;
  let u=q/r;
  let d=length(u);
  let width=clamp(dx/min(r.x,r.y),.12,.85);
  let mask=1.-smoothstep(1.-width,1.+width,d);
  if(submerged==0.||mask==0.){return vec3f(0.);}
  let slip=v.xy+vec2f(rel.y,-rel.x)*v.z-c.yz/max(.0001,depth);
  let velocity=length(slip);
  let grad=u/r;
  let normal=(side*grad.x+fwd*grad.y)/max(.0001,length(grad));
  let approaching=max(0.,dot(slip,normal));
  // A local relaxation towards the body's normal velocity. A small
  // tangential component carries the tail. Opposite faces never pull.
  let alpha=mask*submerged*(1.-exp(-v.w*(3.+1.85*velocity/max(dx,min(r.x,r.y)))));
  let dv=alpha*(normal*approaching*.84+.16*slip);
  return vec3f(dv,alpha);
}`)
const limit=wgslFn(`fn dragLimit(c:vec4f,k:vec3f,dx:f32)->vec4f{
  let delta=k.xy/max(1.,k.z);
  let speed=length(c.yz)/c.x;
  // Reserve wave-speed budget for both axes. Do not slow unrelated
  // existing flow or alter mass, the static bed or a dry cell.
  let bound=max(speed,.5*(.91*120.*dx-2.*sqrt(9.81*c.x)));
  let next=c.yz+c.x*delta;
  let scale=min(1.,c.x*bound/max(.000001,length(next)));
  return vec4f(c.x,next*scale,c.w);
}`)

/** Momentum coupling for a prescribed body. Apply once before each
 * 1/60 s RiverField tick. The solver transports depth and foam normally. */
export function createRiverDrag(state:StorageBufferAttribute,{sections,...options}:DragOptions){
  const {width,height,dx}=riverLayout({state,foam:state},{...options,upstreamExtension:0,downstreamExtension:0})
  if(!sections.length||sections.length>16)throw RangeError('Expected 1–16 drag sections')
  let radius=0
  const shapes=sections.map(({x,z,bottom,width:w,length:l})=>{
    if(![x,z,bottom,w,l].every(n=>Number.isFinite(Math.fround(n)))||Math.min(l,w)<dx)
      throw RangeError('Drag sections must span at least one cell')
    radius=Math.max(radius,Math.hypot(x,z)+Math.max(w,l)/2*(1+Math.min(.85,2*dx/Math.min(w,l))))
    return {shape:uniform(new Vector4(x,z,w,l)),bottom:uniform(bottom)}
  })
  const span=Math.ceil(2*radius/dx)+2
  const nx=Math.min(width,span),nz=Math.min(height,span)
  const water=storage(state,'vec4')
  const pose=uniform(new Vector4()),velocity=uniform(new Vector4())
  const patch=uniform(new Vector4(0,0,width,height))
  const pass=Fn(()=>{
    const x=instanceIndex.mod(uint(nx)).toFloat().add(patch.x)
    const z=instanceIndex.div(uint(nx)).toFloat().add(patch.y)
    const index=uint(z.mul(width).add(x))
    const c=water.element(index).toVar()
    If(c.x.greaterThan(.0001),()=>{
      const p=vec2(x,z).add(.5).sub(patch.zw.mul(.5)).mul(dx)
      const impulse=vec3(0).toVar()
      for(const {shape,bottom} of shapes){
        const k=push({p,c,pose,v:velocity,shape,bottom,dx}) as Node<'vec3'>
        impulse.addAssign(k)
      }
      If(impulse.z.greaterThan(0),()=>{
        water.element(index).assign(limit({c,k:impulse,dx}) as Node<'vec4'>)
      })
    })
  })().compute(nx*nz).setName('River body drag')
  let disposed=false,owner:WebGPURenderer|undefined
  return {
    cells:nx*nz,
    apply(renderer:WebGPURenderer,{body}:{body:DragPose}){
      if(disposed)throw Error('River drag disposed')
      if(!renderer.hasInitialized()||owner&&owner!==renderer)throw Error('Expected the same initialized renderer')
      const {x,y,z,heading,vx,vz,turnRate=0}=body
      if(![x,y,z,heading,vx,vz,turnRate].every(n=>Number.isFinite(Math.fround(n))))throw RangeError('Invalid body motion')
      if(Math.abs(x)>width*dx/2+radius||Math.abs(z)>height*dx/2+radius)return
      patch.value.x=Math.min(width-nx,Math.max(0,Math.floor(x/dx+(width-nx)/2)))
      patch.value.y=Math.min(height-nz,Math.max(0,Math.floor(z/dx+(height-nz)/2)))
      pose.value.set(x,z,heading,y)
      velocity.value.set(vx,vz,turnRate,1/60)
      owner=renderer
      renderer.compute(pass)
    },
    dispose(){if(!disposed){pass.dispose();disposed=true}},
  }
}
