import {meshStream} from '../mesh-stream'
import {asset,thumbnail,required} from '../first-assets'
import {opening,nested,detail as loadDetail} from '../preload'
import {BufferAttribute,BufferGeometry,RepeatWrapping,SRGBColorSpace,Texture} from 'three/webgpu'

const rock=[
  new URL('../assets/bay-cliff.webp',import.meta.url),
  new URL('../assets/bay-cliff-normal.webp',import.meta.url),
  new URL('../assets/bay-rock.webp',import.meta.url),
  new URL('../assets/bay-rock-normal.webp',import.meta.url),
]
const pebbles=[
  new URL('../assets/bay-pebbles.webp',import.meta.url),
  new URL('../assets/bay-pebbles-normal.webp',import.meta.url),
]

export function shoreMeshes(bytes:ArrayBuffer){
  const data=new Uint16Array(bytes)
  let offset=0
  function read(){
    const n=data[offset],length=data[offset+2]+65536*data[offset+3]
    offset+=4
    if(!n||!length||length%3||offset+n*5+length>data.length)throw Error('Invalid shore mesh')
    const p=new Float32Array(n*3),uv=new Float32Array(n*2)
    for(let i=0;i<n;i++){
      for(let j=0;j<3;j++)p[3*i+j]=(data[offset++]-32768)/1024
      for(let j=0;j<2;j++)uv[2*i+j]=(data[offset++]-16384)/32768
    }
    const geometry=new BufferGeometry()
    geometry.setAttribute('position',new BufferAttribute(p,3))
    geometry.setAttribute('uv',new BufferAttribute(uv,2))
    geometry.setIndex(new BufferAttribute(data.subarray(offset,offset+length),1))
    offset+=length
    return geometry
  }
  return {cliff:read(),farCliff:read(),rock:read(),farRock:read(),
    talus:offset<data.length?read():undefined}
}
export type ShoreMeshes=ReturnType<typeof shoreMeshes>

// Start with the hydraulic terrain. Swap the complete set in one turn,
// even when the mesh arrives much earlier than the last bitmap.
export function loadShore(apply:(meshes:ShoreMeshes,maps:Texture[])=>()=>void){
  return load(rock,apply)
}

export function loadBoulders(apply:(meshes:ShoreMeshes,maps:Texture[])=>()=>void){
  return load(rock.slice(2),apply)
}

// Use the same packed reef as the open breaker. Its positions use
// half-millimetre units and its UV charts fill the unsigned range.
export function ledgeMesh(bytes:ArrayBuffer){
  const data=new Uint16Array(bytes),n=data[0],length=data.length-1-5*n
  if(!n||length<3||length%3)throw Error('Invalid reef')
  const p=new Float32Array(3*n),uv=new Float32Array(2*n)
  for(let i=0;i<n;i++){
    const j=1+i*5
    for(let k=0;k<3;k++)p[3*i+k]=(data[j+k]-32768)/2048
    uv[i*2]=data[j+3]/65535
    uv[i*2+1]=data[j+4]/65535
  }
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(p,3))
  geometry.setAttribute('uv',new BufferAttribute(uv,2))
  geometry.setIndex(new BufferAttribute(data.subarray(1+5*n),1))
  return geometry
}

type Place=(meshes:ShoreMeshes,maps:Texture[],ledge:BufferGeometry)=>()=>void
export function loadBayRocks(place:Place){
  return load([...rock.slice(2),new URL('../assets/surf-reef.webp',import.meta.url)],undefined,undefined,place)
}

const sand=[
  new URL('../assets/bay-sand.webp',import.meta.url),
  new URL('../assets/bay-sand-normal.webp',import.meta.url),
]

export function loadMasonry(apply:(maps:Texture[])=>void){
  return load([...rock.slice(2),...sand],undefined,apply)
}

export function loadGrains(apply:(maps:Texture[])=>void){
  return load(sand,undefined,apply)
}

export function loadPebbles(apply:(maps:Texture[])=>void,high=false){
  return load(high?[...pebbles,...sand]:pebbles,undefined,apply)
}

export function loadSand(apply:(maps:Texture[])=>void){
  return load([
    new URL('../assets/cargo-sand.webp',import.meta.url),
    new URL('../assets/dive-sand.webp',import.meta.url),
  ],undefined,apply)
}

function load(urls:URL[],arch?: (meshes:ShoreMeshes,maps:Texture[])=>()=>void,beach?: (maps:Texture[])=>void,place?:Place){
  const controller=new AbortController()
  const {signal}=controller
  const maps:Texture[]=[]
  let release:(()=>void)|undefined
  async function request(url:URL){
    const response=await asset(url,signal)
    if(!response.ok)throw Error('Could not load '+url)
    return response
  }
  function dispose(){
    controller.abort()
    release?.()
    release=undefined
    for(const map of maps)if(map){map.dispose();(map.image as ImageBitmap).close()}
    maps.length=0
  }
  const build=nested()
  async function start(){
    if(typeof window==='undefined')return
    const small=urls.map(thumbnail)
    const direct=urls.every(required)
    const preview=!direct&&urls.every((url,i)=>required(url)||small[i])
    async function images(full:boolean,list=urls){
      return Promise.all(list.map(async(url,i)=>{
        const blob=full||required(url)?await (await request(url)).blob():small[i]!
        const bitmap=await createImageBitmap(blob,{colorSpaceConversion:'none'})
        if(signal.aborted)bitmap.close()
        return bitmap
      }))
    }
    async function install(){
      const read=()=>Promise.all([
        arch||place?request(new URL('../assets/bay-shore.bin',import.meta.url)).then(r=>r.arrayBuffer()).then(data=>meshStream(data,'shore')):undefined,
        place?request(new URL('../assets/surf-reef.bin',import.meta.url)).then(r=>r.arrayBuffer()).then(data=>meshStream(data,'reef')):undefined,
        images(!preview),
      ])
      const [source,reef,images0]=await (direct||preview?read():loadDetail(read))
      if(signal.aborted)return
      images0.forEach((bitmap,i)=>{
        const map=maps[i]=new Texture(bitmap)
        map.flipY=false
        if(i%2===0)map.colorSpace=SRGBColorSpace
        if(beach)map.anisotropy=4
        map.wrapS=map.wrapT=RepeatWrapping
        map.needsUpdate=true
      })
      build(()=>{
        if(place&&source&&reef)release=place(shoreMeshes(source),maps,ledgeMesh(reef))
        else if(arch&&source)release=arch(shoreMeshes(source),maps)
        else beach?.(maps)
      })
    }
    try{
      if(!preview){
        if(direct)await opening(install())
        else await install()
        return
      }
      const initial=opening(install())
      // Flood uses full masonry from the first draw. Only replace the
      // smaller sand maps, without decoding the rock textures twice.
      const [,bitmaps]=await Promise.all([initial,loadDetail(()=>images(true,urls.filter(url=>!required(url))))])
      if(signal.aborted){for(const bitmap of bitmaps)bitmap.close();return}
      let next=0
      maps.forEach((map,i)=>{
        if(required(urls[i]))return
        const bitmap=bitmaps[next++]
        map.dispose()
        ;(map.image as ImageBitmap).close()
        map.image=bitmap
        map.needsUpdate=true
      })
    }catch{dispose()}
  }
  return {ready:start(),dispose}
}
