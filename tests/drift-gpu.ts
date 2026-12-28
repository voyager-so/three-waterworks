import {
  Color, PerspectiveCamera, Scene, RenderTarget, type ComputeNode, type Mesh,
  type StorageBufferAttribute, type WebGPURenderer,
} from 'three/webgpu'
import { createWaveBands } from '../src/spectral/bands'
import { createSpindrift } from '../src/spectral/drift'

/** Compare identity and compact draws with the exact same live wave maps.
 * Independently enumerate GPU mask bits on CPU, including the layer seam. */
export async function checkDrift(renderer:WebGPURenderer, makeDrift=createSpindrift){
  const bands=createWaveBands({size:128,windSpeed:14,direction:1.04,fetch:140000,choppiness:1.35})
  const identity=new Scene(),compact=new Scene()
  const a=makeDrift(identity,bands,1.04,14),b=makeDrift(compact,bands,1.04,14)
  const camera=new PerspectiveCamera(58,2,.05,150)
  const target=new RenderTarget(256,128)
  const old=renderer.getRenderTarget(), color=renderer.getClearColor(new Color()), alpha=renderer.getClearAlpha()
  const auto=renderer.autoClear
  const autoColor=renderer.autoClearColor
  let first:Uint8Array|undefined, firstIDs:Uint32Array|undefined
  type Binding={isStorageBuffer?:boolean,attribute:StorageBufferAttribute}
  const {_bindings}=renderer as unknown as {_bindings:{getForCompute(p:ComputeNode):{bindings:Binding[]}[]}}
  let mask:StorageBufferAttribute,active:StorageBufferAttribute
  const capture={backend:renderer.backend,compute(p:ComputeNode[]){
    renderer.compute(p)
    const buffers=(i:number)=>_bindings.getForCompute(p[i]).flatMap(g=>g.bindings)
      .filter(x=>x.isStorageBuffer).map(x=>x.attribute)
    mask=buffers(0)[0]
    active=buffers(3).find(x=>x.count===102400)!
  }} as unknown as WebGPURenderer
  async function image(scene:Scene){
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    const data=await renderer.readRenderTargetPixelsAsync(target,0,0,256,128)
    if(!(data instanceof Uint8Array)||data.length!==256*128*4)throw Error('Expected tightly packed RGBA8')
    return data
  }
  async function frame(t:number,x:number){
    camera.position.set(x,4,10)
    camera.lookAt(x-5,1,-9)
    bands.update(renderer,t)
    a.update(t)
    b.update(t)
    b.prepare(capture,camera.position)
    const before=await image(identity),after=await image(compact)
    const commands=compact.children.map(mesh=>(mesh as Mesh).geometry.indirect!)
    const [bits,ids,...draws]=await Promise.all([mask,active,...commands].map(async buf=>
      new Uint32Array(await renderer.getArrayBufferAsync(buf))))
    const counts=[0,0]
    for(let i=0;i<102400;i++){
      if((bits[i>>>5]&(1<<(i&31)))===0)continue
      const layer=Number(i>=36864),start=layer*36864
      if(ids[start+counts[layer]++]!==i-start)throw Error('Drift order at '+i)
    }
    for(const [i,n] of counts.entries()){
      if(draws[i].join()!==[6,n,0,0,0].join()||!n)throw Error('Drift command '+draws[i])
    }
    const list=new Uint32Array([...ids.slice(0,counts[0]),...ids.slice(36864,36864+counts[1])])
    if(t===5 && x===6){
      if(first&&firstIDs){
        if(firstIDs.length!==list.length||firstIDs.some((id,i)=>id!==list[i]))throw Error('Rewind changed IDs')
        if(first.some((v,i)=>v!==after[i]))throw Error('Rewind changed RGBA')
      }else{
        first=after.slice()
        firstIDs=list
      }
    }
    let lit=0,worst=0,changed=0,transparent=0,partial=0
    for(let i=0;i<before.length;i+=4){
      if(before[i]||before[i+1]||before[i+2])lit++
      if(!before[i+3])transparent++
      else if(before[i+3]<255)partial++
      let d=0
      for(let j=i;j<i+4;j++)d=Math.max(d,Math.abs(before[j]-after[j]))
      if(d>0)changed++
      worst=Math.max(worst,d)
    }
    if(!lit||!transparent||!partial||changed)throw Error('Drift image mismatch '+JSON.stringify({lit,changed,worst,transparent,partial}))
    return {t,x,counts,lit,worst,changed,transparent,partial}
  }
  try{
    renderer.setClearColor(0,0)
    renderer.autoClear=renderer.autoClearColor=true
    const result=[]
    for(const [t,x] of [[5,6],[5,-15],[8,-15],[5,6]])result.push(await frame(t,x))
    if(JSON.stringify(result[0])!==JSON.stringify(result[3]))throw Error('Drift rewind')
    b.update(5,false)
    b.prepare(capture,camera.position)
    if((await image(compact)).some(v=>v!==0))throw Error('Disabled spray did not clear RGBA')
    b.update(5,true)
    b.prepare(capture,camera.position)
    const resumed=await image(compact)
    if(!first||first.some((v,i)=>v!==resumed[i]))throw Error('Resume changed RGBA')
    return result
  }finally{
    renderer.setRenderTarget(old)
    renderer.setClearColor(color,alpha)
    renderer.autoClear=auto
    renderer.autoClearColor=autoColor
    a.dispose();b.dispose();bands.dispose();target.dispose()
  }
}
