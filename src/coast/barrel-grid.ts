import {IndirectStorageBufferAttribute,InstancedBufferGeometry,PlaneGeometry,StorageBufferAttribute,type Node} from 'three/webgpu'
import {Fn,If,Loop,atomicAdd,atomicStore,float,instanceIndex,mix,storage,uint,vec2,vertexIndex,wgslFn} from 'three/tsl'

// One instance covers a tile of coarse cells or one cell subdivided to 4 cm.
// Grow the fine lattice out of coincident coarse vertices. At zero weight
// each parent triangle has exactly one nondegenerate child, including on
// tile boundaries. Odd subdivision gives a unique nearest parent.
const side=5
export function barrelGrid(size:number,apron:number,dx:number,coords:StorageBufferAttribute){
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
  const point=(id:Node<'uint'>,width:number)=>vec2(id.mod(uint(width)),id.div(uint(width)))
  const index=(p:Node<'vec2'>)=>{
    const q=p.clamp(0,size-1)
    return uint(q.x.add(q.y.mul(size)))
  }
  // The detector starts every fixed step before packing the indirect draw.
  function reset(){If(instanceIndex.equal(uint(0)),()=>{atomicStore(counter,uint(0))})}
  const pack=Fn(()=>{
    const tile=instanceIndex,origin=point(tile,tiles).mul(side).sub(apron).toVar()
    const peak=float(0).toVar()
    Loop({type:'uint',start:0,end:(side+1)**2},({i})=>{
      const j=index(origin.add(point(i,side+1)))
      peak.assign(peak.max(pos.element(j).w))
    })
    const fine=peak.greaterThan(0)
    const slot=atomicAdd(counter,fine.select(uint(stride),uint(1))).toVar()
    const base=tile.mul(uint(stride))
    If(fine,()=>{
      Loop({type:'uint',start:0,end:stride},({i})=>{
        out.element(slot.add(i)).assign(base.add(i).add(uint(ids.length)))
      })
    }).Else(()=>{out.element(slot).assign(base)})
  })().compute(tiles*tiles).setName('Refine pitching coast tiles')
  const id=storage(list,'uint').toReadOnly().element(instanceIndex)
  const code=id.mod(uint(ids.length))
  const origin=point(code.div(uint(stride)),tiles).mul(side)
  const sub=point(code.mod(uint(stride)),side),v=point(vertexIndex,side+1)
  const local=id.greaterThanEqual(uint(ids.length)).select(sub.mul(side).add(v).div(side),v)
  const raw=origin.add(local).min(last).sub(apron)
  const parent=raw.round()
  const weight=pos.element(index(parent)).w.smoothstep(0,.29)
  const coord=mix(parent,raw,weight)
  const project=wgslFn(`fn barrelGrid(p:vec2f)->vec2f{
    let d=p-${((size-1)*.5).toFixed(1)};
    let a=max(vec2f(0.),abs(d)-${((size-1)*.5).toFixed(1)})/${apron}.;
    return d*${dx}+sign(d)*665.*a*a*a;
  }`)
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
  return {geometry,p,sample,sampleFlow,reset,passes:[pack],dispose(){list.dispose();draw.dispose()}}
}
