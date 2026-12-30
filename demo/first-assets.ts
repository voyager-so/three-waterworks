import * as DownloadWorker from './download-worker?worker'
// The opening set runs alongside the renderer and workers. Only the
// second set can wait until all of those requests finish.
const assets:Record<string,string>=typeof window==='undefined'?{}:import.meta.glob<string>('./assets/*.{bin,webp}',{eager:true,query:'?url',import:'default'})
const rock=['bay-rock','bay-rock-normal']
const stone=['bay-cliff','bay-cliff-normal',...rock]
const sand=['bay-sand','bay-sand-normal']
const gravel=['bay-pebbles','bay-pebbles-normal']
const weather=['sky-overcast','sky-day','sky-evening']
const plants=(...kinds:string[])=>kinds.flatMap(k=>['flora-'+k+'.bin','flora-'+k,'flora-'+k+'-far'])
const jungle=plants('sumac','pachira','fern','island')
const floats=['cargo-crate','cargo-barrel','cargo-ring']
const rig=['hull','sails','deck','aft','rigging','details','interior']
const shore='bay-shore.bin',reef='surf-reef.bin'
const trees='first-trees.bin',beach='first-shore.bin'
const first:Record<string,string[]>={
  coast:[beach,trees,shore,reef],
  cascade:[beach,trees,shore,'flora-fir.bin','flora-fir'],
  river:[beach,trees,shore,'flora-fir.bin','flora-fir'],
  surf:[beach,trees,reef,'surf-reef'],
  galleon:['galleon.bin','first-ship.bin','sky-overcast'],
  reef:[trees,'sky-day'],sunset:[trees,'sky-dusk'],night:[trees,'sky-day'],
  dive:[trees,'first-seabed.bin','sky-day'],ford:[trees,beach],
  tide:[beach,shore,'sky-evening'],storm:['first-stone.bin',shore,'sky-overcast'],
  beacon:[beach,shore,'sky-overcast'],flood:['first-sand.bin',...rock],
  cargo:['sky-evening','first-cargo.bin',...floats.map(k=>k+'.bin')],flats:['sky-evening','cargo-sand','dive-sand'],
  offshore:weather,rescue:weather,passage:weather,airlift:weather,
  port:['sky-moon'],ice:['sky-dusk'],sail:['sky-day'],race:['sky-evening'],ballast:['sky-overcast'],
}
export const background:Record<string,string[]>={
  coast:['sky-day','surf-reef',...sand,...gravel,...stone,...plants('sumac','scrub')],
  cascade:[...stone,...gravel,'flora-fir-far',...plants('fern','sumac')],
  river:[...plants('sumac'),...rock,'flora-fir-far',...plants('fern','scrub'),'flora-island.bin','flora-island',...gravel],
  surf:[...sand,...plants('island','pachira'),'flora-scrub.bin','flora-scrub-far'],
  galleon:['galleon-surface.bin',...rig.flatMap(k=>['galleon-'+k,'galleon-'+k+'-surface']),'sky-dusk'],
  cargo:floats.flatMap(k=>[k,k+'-surface']),
  reef:jungle,dive:['dive-stone','dive-sand','dive-relief',...jungle],sunset:plants('scrub','sumac','fir'),night:plants('island','sumac'),
  ford:[...gravel,...plants('island','fir','sumac','fern')],
  tide:[...stone,...sand],storm:[...stone,'sky-evening'],
  beacon:[...stone,'sky-day','sky-evening'],flood:sand,
}

type Read=Promise<Blob>
// A slot is held through body consumption. This also covers detail
// requested by a constructor on tiers without a preview manifest.
function transfers(){
  const queue:(()=>Promise<void>)[]=[]
  let free=0
  function pump(){
    while(free&&queue.length){
      free--
      void queue.shift()!().then(()=>{free++;pump()})
    }
  }
  return {
    open(){free=6;pump()},
    read(load:()=>Read){
      return new Promise<Blob>((resolve,reject)=>{
        queue.push(()=>load().then(resolve,reject))
        pump()
      })
    },
  }
}
// Keep only the transfers that overlap a long synchronous build on a
// separate thread. All other studies use the in-page queue above.
function meshDownloads(signal:AbortSignal,queue:ReturnType<typeof transfers>){
  let worker:Worker
  try{worker=new DownloadWorker.default()}catch{return}
  const pending=new Map<string,{resolve:(b:Blob)=>void,reject:(e:Error)=>void}>()
  const early:string[]=[],late:string[]=[]
  function stop(){
    worker.terminate()
    for(const {reject} of pending.values())reject(signal.reason)
    pending.clear()
  }
  signal.addEventListener('abort',stop,{once:true})
  // Some browsers report a blocked worker asynchronously. Preserve
  // the same two barriers and concurrency limit in that case.
  let begin!:()=>void,release!:()=>void
  const renderer=new Promise<void>(resolve=>{begin=resolve})
  const opening=new Promise<void>(resolve=>{release=resolve})
  worker.onerror=async event=>{
    event.preventDefault()
    worker.terminate()
    async function retry(url:string,detail:boolean){
      const request=pending.get(url)
      if(!request)return
      const load=async()=>{
        const response=await fetch(url,{signal})
        if(!response.ok)throw Error('Missing scene asset '+url)
        return response.blob()
      }
      await (detail?queue.read(load):load()).then(request.resolve,request.reject)
    }
    await renderer
    await Promise.all(early.map(url=>retry(url,false)))
    await opening
    for(const url of late)void retry(url,true)
  }
  const timing=new URLSearchParams(location.search).has('timing')
  worker.onmessage=({data:{url,blob,start,end}})=>{
    const request=pending.get(url)
    if(!request)return
    pending.delete(url)
    if(!blob){request.reject(Error('Missing scene asset '+url));return}
    request.resolve(blob)
    if(timing){
      performance.measure('Water transfer',{start:Math.max(0,start-performance.timeOrigin),end:end-performance.timeOrigin,detail:url})
    }
  }
  return {
    read(url:string,detail:boolean){
      const urls=detail?late:early
      urls.push(url)
      return new Promise<Blob>((resolve,reject)=>pending.set(url,{resolve,reject}))
    },
    begin(){begin();worker.postMessage({urls:early,detail:false})},
    release(){release();worker.postMessage({urls:late,detail:true})},
  }
}
let detail:ReturnType<typeof transfers>|undefined
let current:string|undefined,controller:AbortController|undefined
let detailed=false
const foreground=new Set<string>()
const reads=new Map<string,Read>()
let bed:HTMLImageElement|undefined
const samples=new Map<string,Blob>()
let packed:Promise<void>|undefined
// These packs are shared across studies. Retain only their compressed
// bytes, not decoded bitmaps or full-resolution assets.
const packs=new Map<string,Blob>()

async function unpack(blob:Blob,signal:AbortSignal){
  const data=await blob.arrayBuffer()
  if(signal.aborted)return
  const length=new DataView(data).getUint32(0,true)
  const index:Record<string,number>=JSON.parse(new TextDecoder().decode(new Uint8Array(data,4,length)))
  let offset=4+length
  for(const [key,size] of Object.entries(index)){
    samples.set(key,blob.slice(offset,offset+size,'image/webp'))
    offset+=size
  }
}

export function startAssets(id:string,high:boolean,dependencies:unknown[]=[]){
  if(current===id&&high===detailed)return
  detailed=high
  controller?.abort()
  bed=undefined
  foreground.clear()
  reads.clear()
  samples.clear()
  current=id
  controller=new AbortController()
  const {signal}=controller
  const pending:Promise<void>[]=[]
  const poster=document.querySelector<HTMLImageElement>('#preview')
  if(poster&&!poster.complete)dependencies.push(poster.decode().catch(()=>{}))
  // Let the renderer arrive before the bulky terrain data so terrain
  // construction can overlap mesh transfer on a single shared link.
  const renderer=high&&id==='coast'?import('three/webgpu').then(({WebGPURenderer})=>WebGPURenderer):undefined
  if(id==='galleon')dependencies.push(import('three/addons/libs/meshopt_decoder.module.js'))
  const queue=detail=transfers()
  const worker=(renderer||high&&id==='river')&&!assets['./assets/bay-shore.bin']?.startsWith('data:')?meshDownloads(signal,queue):undefined
  function start(name:string,late=false){
    const file=name.endsWith('.bin')?name:name+'.webp'
    const path=assets['./assets/'+file]
    if(!path||path.startsWith('data:'))return
    const url=new URL(path,import.meta.url).href
    if(!late)foreground.add(url)
    const cached=packs.get(url)
    if(cached){
      pending.push(unpack(cached,signal))
      return
    }
    const load=()=>fetch(url,{signal}).then(r=>{
      if(!r.ok)throw Error('Missing scene asset '+file)
      return r.blob()
    })
    const terrain=renderer&&(name===shore||name===reef)
    if(worker&&(late||terrain)){
      const read=worker.read(url,late)
      reads.set(url,read)
      void read.catch(()=>{})
      return
    }
    const read=late?queue.read(load):terrain?renderer.then(load):load()
    if(name.startsWith('first-'))pending.push(read.then(blob=>{
      packs.set(url,blob)
      return unpack(blob,signal)
    }).catch(()=>{}))
    else{
      reads.set(url,read)
      void read.catch(()=>{})
    }
    return read
  }
  if(high){
    if(id==='sail'){
      bed=new Image()
      bed.src=new URL('./assets/bay-pebbles.webp',import.meta.url).href
    }
    for(const name of first[id]??[])dependencies.push(start(name))
    for(const file of background[id]??[])start(file,true)
  }else if(id==='galleon')dependencies.push(start('galleon.bin'))
  if(worker)dependencies.push(Promise.resolve(renderer).then(worker.begin))
  const complete=Promise.allSettled(dependencies).then(()=>{
    worker?.release()
    queue.open()
  })
  // Keep the main thread available for the handoff, except where a long
  // mesh transfer can overlap terrain or ship construction.
  if((!worker||!renderer)&&id!=='galleon')pending.push(complete)
  packed=Promise.all(pending).then(()=>{})
}

export function assetsReady(){return packed}

export function finishAssets(id:string){
  if(current!==id)return
  samples.clear()
  bed=undefined
  foreground.clear()
  reads.clear()
  current=undefined
  detail=undefined
}

export function sample(name:string){return samples.get(name)}
export function thumbnail(url:URL){
  return sample(url.pathname.split('/').pop()!.replace(/(-[\w-]{8})?\.webp$/,''))
}

export async function imageAsset(url:URL,small?:Blob){
  if(bed&&bed.src===url.href){
    const image=bed
    await image.decode()
    return image
  }
  const read=reads.get(url.href)
  const blob=small??(read&&await read)
  const image=new Image()
  image.src=blob?URL.createObjectURL(blob):url.href
  try{
    await image.decode()
    return image
  }finally{if(blob)URL.revokeObjectURL(image.src)}
}

export function required(url:URL){return foreground.has(url.href)}

export async function asset(url:URL,signal:AbortSignal){
  let read=reads.get(url.href)
  if(!read&&detail){
    read=detail.read(async()=>{
      const response=await fetch(url,{signal})
      if(!response.ok)throw Error('Missing scene asset '+url.pathname)
      return response.blob()
    })
    reads.set(url.href,read)
  }
  if(!read)return fetch(url,{signal})
  const blob=await read
  if(signal.aborted)throw signal.reason
  return new Response(blob)
}
