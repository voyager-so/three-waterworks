import {Matrix4,type Camera,type WebGPURenderer,IndirectStorageBufferAttribute,InstancedBufferGeometry,PlaneGeometry,StorageBufferAttribute,type Node} from 'three/webgpu'
import {Fn,If,Loop,atomicAdd,atomicStore,float,instanceIndex,mix,storage,uint,uniform,vec2,vertexIndex,wgslFn} from 'three/tsl'

// One instance covers a tile of coarse cells or one cell subdivided to 4 cm.
// Grow the fine lattice out of coincident coarse vertices. At zero weight
// each parent triangle has exactly one nondegenerate child, including on
// tile boundaries. Odd subdivision gives a unique nearest parent.
const side=5
export function barrelGrid(size:number,apron:number,dx:number,coords:StorageBufferAttribute,water?:ReturnType<typeof storage<'vec4'>>){
  const last=size-1+2*apron,tiles=Math.ceil(last/side),stride=side*side
  const plane=new PlaneGeometry(1,1,side,side)
  const geometry=new InstancedBufferGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position',plane.attributes.position)
  plane.dispose()
  const ids=new Uint32Array(tiles*tiles*stride)
  for(let i=0;i<tiles*tiles;i++)ids[i]=i*stride
  const list=new StorageBufferAttribute(ids,1)
  const draw=new IndirectStorageBufferAttribute(new Uint32Array([stride*6,tiles*tiles,0,0,0]),1)
  geometry.setIndirect(draw)
  geometry.instanceCount=ids.length
  const counter=storage(draw,'uint').toAtomic().element(uint(1))
  const out=storage(list,'uint')
  const pos=storage(coords,'vec4').toReadOnly()
  // Use the same continuous parent weights in packing and drawing.
  // Refine the moving contact line even after the wave has collapsed.
  function refinement(i:Node<'uint'>){
    const front=pos.element(i).w
    if(!water)return front
    const c=water.element(i)
    const shallow=c.x.smoothstep(.001,.01).mul(c.x.smoothstep(.035,.075).oneMinus())
    return front.max(shallow.mul(c.yz.length().smoothstep(.0015,.009)))
  }
  const point=(id:Node<'uint'>,width:number)=>vec2(id.mod(uint(width)),id.div(uint(width)))
  const index=(p:Node<'vec2'>)=>{
    const q=p.clamp(0,size-1)
    return uint(q.x.add(q.y.mul(size)))
  }
  const project=wgslFn(`fn barrelGrid(p:vec2f)->vec2f{
    let d=p-${((size-1)*.5).toFixed(1)};
    let a=max(vec2f(0.),abs(d)-${((size-1)*.5).toFixed(1)})/${apron}.;
    return d*${dx}+sign(d)*665.*a*a*a;
  }`)
  // Pack per view, including when a paused scene changes camera. Bound
  // the expanded apron by its projected corners. Allow three metres on
  // either side for overturn, crest lean and offshore displacement.
  const clip=uniform(new Matrix4())
  const visible=wgslFn(`fn coastVisible(a:vec2f,b:vec2f,levels:vec2f,m:mat4x4f)->bool{
    let centre=.5*vec3f(a.x+b.x,levels.x+levels.y,a.y+b.y);
    let radius=.5*vec3f(b.x-a.x,levels.y-levels.x,b.y-a.y)+3.;
    let q=m*vec4f(centre,1.);
    let t=transpose(m);
    for(var i=0u;i<2u;i++){
      if(q.w+q[i]+dot(abs(t[3].xyz+t[i].xyz),radius)<0. ||
         q.w-q[i]+dot(abs(t[3].xyz-t[i].xyz),radius)<0.){return false;}
    }
    return true;
  }`)
  const clear=Fn(()=>{atomicStore(counter,uint(0))})().compute(1)
  const pack=Fn(()=>{
    const tile=instanceIndex,origin=point(tile,tiles).mul(side).sub(apron).toVar()
    const peak=float(0).toVar()
    const levels=vec2(0).toVar()
    Loop({type:'uint',start:0,end:(side+1)**2},({i})=>{
      const j=index(origin.add(point(i,side+1)))
      if(water){
        const cell=water.element(j),stage=cell.x.add(cell.w)
        levels.assign(vec2(levels.x.min(stage),levels.y.max(stage)))
      }
      peak.assign(peak.max(refinement(j)))
    })
    const end=origin.add(side).min(size-1+apron)
    If(visible(project(origin),project(end),levels,clip),()=>{
      const fine=peak.greaterThan(0)
      const slot=atomicAdd(counter,fine.select(uint(stride),uint(1))).toVar()
      const base=tile.mul(uint(stride))
      If(fine,()=>{
        Loop({type:'uint',start:0,end:stride},({i})=>{
          out.element(slot.add(i)).assign(base.add(i).add(uint(ids.length)))
        })
      }).Else(()=>{out.element(slot).assign(base)})
    })
  })().compute(tiles*tiles).setName('Refine pitching coast tiles')
  const id=storage(list,'uint').toReadOnly().element(instanceIndex)
  const code=id.mod(uint(ids.length))
  const origin=point(code.div(uint(stride)),tiles).mul(side)
  const sub=point(code.mod(uint(stride)),side),v=point(vertexIndex,side+1)
  const local=id.greaterThanEqual(uint(ids.length)).select(sub.mul(side).add(v).div(side),v)
  const raw=origin.add(local).min(last).sub(apron)
  const parent=raw.round()
  const weight=refinement(index(parent)).smoothstep(0,.29)
  const coord=mix(parent,raw,weight)
  const p=project(coord) as Node<'vec2'>
  const grid=coord.clamp(0,size-1)
  // Only vertices between solver samples need four buffer reads.
  const aligned=grid.equal(grid.floor()).all()
  function sampleFlow(field:ReturnType<typeof storage<'vec2'>>){
    const a=grid.floor(),f=grid.fract()
    const tap=(u:number,v:number)=>field.element(index(a.add(vec2(u,v))))
    return aligned.select(tap(0,0),mix(mix(tap(0,0),tap(1,0),f.x),mix(tap(0,1),tap(1,1),f.x),f.y))
  }
  function sample(field:typeof pos,x=0,z=0){
    const a=grid.floor().add(vec2(x,z)),f=grid.fract()
    const tap=(u:number,v:number)=>field.element(index(a.add(vec2(u,v))))
    return aligned.select(tap(0,0),mix(mix(tap(0,0),tap(1,0),f.x),mix(tap(0,1),tap(1,1),f.x),f.y))
  }
  const passes=[clear,pack]
  function prepare(renderer:WebGPURenderer,camera?:Camera,world?:Matrix4){
    if(camera){
      clip.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
      if(world)clip.value.multiply(world)
    }else clip.value.identity().multiplyScalar(0)
    renderer.compute(passes)
  }
  return {geometry,p,sample,sampleFlow,prepare,dispose(){clear.dispose();pack.dispose();list.dispose();draw.dispose()}}
}
