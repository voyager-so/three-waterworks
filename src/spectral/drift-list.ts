import {
  IndirectStorageBufferAttribute, StorageBufferAttribute, Vector3,
  type Node, type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, If, Loop, atomicOr, atomicStore, instanceIndex, storage, uint, uniform, wgsl, wgslFn,
} from 'three/tsl'

export const mistSide = 192, dropSide = 256
const split = mistSide ** 2
const total = split + dropSide ** 2
// 32 sites per word, 32 words per lane, one workgroup for the whole scan.
const words = total / 32, lanes = words / 32, boundary = split / 1024
const bits = wgslFn('fn countDrift(mask:u32)->u32{return countOneBits(mask);}')
const next = wgslFn('fn firstDrift(mask:u32)->u32{return firstTrailingBit(mask);}')
const prefix = wgslFn(`fn driftPrefix(lane:u32,n:u32)->u32{
  driftCounts[lane]=n;
  workgroupBarrier();
  var base=0u;
  for(var j=select(0u,${boundary}u,lane>=${boundary}u);j<lane;j++){base+=driftCounts[j];}
  return base;
}`, [wgsl(`var<workgroup> driftCounts:array<u32,${lanes}>;`)])

/** Blend order matters. Atomic append would permute transparent quads every
 * frame. Instead form a bitset, scan its word populations and scatter in
 * ascending site order. Both lists retain their original grid-local IDs. */
export function createDriftList(classify: (id:Node<'uint'>,mist:Node<'bool'>,eye:Node<'vec3'>)=>Node<'bool'>) {
  const eye = uniform(new Vector3())
  const active = new StorageBufferAttribute(Uint32Array.from({length:total},(_,i)=>i<split?i:i-split),1)
  const command = (count:number)=>new IndirectStorageBufferAttribute(new Uint32Array([6,count,0,0,0]),1)
  const mistDraw = command(split), dropDraw = command(total-split)
  const mask = new StorageBufferAttribute(new Uint32Array(words),1)
  const offset = new StorageBufferAttribute(new Uint32Array(words),1)
  const occupancy = storage(mask,'uint').toAtomic()
  const masks = storage(mask,'uint').toReadOnly()
  const offsets = storage(offset,'uint')
  const ids = storage(active,'uint')
  const clear = Fn(()=>{
    atomicStore(occupancy.element(instanceIndex),uint(0))
  })().compute(words).setName('Clear offshore spray')
  const mark = Fn(()=>{
    const i = instanceIndex
    const mist = i.lessThan(uint(split))
    const id = mist.select(i,i.sub(uint(split)))
    If(classify(id,mist,eye),()=>{
      atomicOr(occupancy.element(i.div(uint(32))),uint(1).shiftLeft(i.mod(uint(32))))
    })
  })().compute(total).setName('Classify offshore spray')
  const scan = Fn(()=>{
    const lane = instanceIndex
    const sum = uint(0).toVar()
    const block = lane.mul(uint(32))
    Loop({type:'uint', start:0, end:32},({i})=>{
      const word = block.add(i)
      offsets.element(word).assign(sum)
      sum.addAssign(bits(masks.element(word)) as Node<'uint'>)
    })
    const base = (prefix(lane,sum) as Node<'uint'>).toVar()
    If(lane.equal(uint(boundary-1)),()=>{storage(mistDraw,'uint').element(uint(1)).assign(base.add(sum))})
    If(lane.equal(uint(lanes-1)),()=>{storage(dropDraw,'uint').element(uint(1)).assign(base.add(sum))})
    Loop({type:'uint', start:0, end:32},({i})=>{
      offsets.element(block.add(i)).addAssign(base)
    })
  })().compute([1,1,1],[lanes]).setName('Scan offshore spray')
  const scatter = Fn(()=>{
    const i = instanceIndex
    const start = i.mul(uint(32))
    const section = start.lessThan(uint(split)).select(uint(0),uint(split))
    const remaining = masks.element(i).toVar()
    const dest = offsets.element(i).add(section)
    const count = (bits(remaining) as Node<'uint'>).toVar()
    Loop({type:'uint',start:0,end:count},({i:k})=>{
      ids.element(dest.add(k)).assign(start.sub(section).add(next(remaining) as Node<'uint'>))
      remaining.assign(remaining.bitAnd(remaining.sub(uint(1))))
    })
  })().compute(words).setName('Scatter offshore spray')
  const passes = [clear,mark,scan,scatter]
  let backend:object|undefined, stamp:number|undefined
  return {
    draw(mist:boolean){
      const index = mist?instanceIndex:instanceIndex.add(uint(split))
      return { command:mist?mistDraw:dropDraw, id:storage(active,'uint').toReadOnly().element(index) }
    },
    prepare(renderer:WebGPURenderer,p:Vector3,t:number) {
      const owner = renderer.backend??renderer
      if(backend===owner && stamp===t && eye.value.x===p.x && eye.value.z===p.z)return
      stamp = undefined
      eye.value.copy(p)
      renderer.compute(passes)
      stamp = t
      backend = owner
    },
    dispose(){
      for(const item of [...passes,active,mask,offset,mistDraw,dropDraw])item.dispose()
    },
  }
}
