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
  return {cliff:read(),farCliff:read(),rock:read(),farRock:read()}
}
export type ShoreMeshes=ReturnType<typeof shoreMeshes>

// Start with the hydraulic terrain. Swap the complete set in one turn,
// even when the mesh arrives much earlier than the last bitmap.
export function loadShore(apply:(meshes:ShoreMeshes,maps:Texture[])=>()=>void){
  return load(rock,apply)
}

export function loadPebbles(apply:(maps:Texture[])=>void){
  return load(pebbles,undefined,apply)
}

function load(urls:URL[],arch?: (meshes:ShoreMeshes,maps:Texture[])=>()=>void,beach?: (maps:Texture[])=>void){
  const controller=new AbortController()
  const {signal}=controller
  const maps:Texture[]=[]
  let release:(()=>void)|undefined
  async function request(url:URL){
    const response=await fetch(url,{signal})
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
  async function start(){
    if(typeof window==='undefined')return
    let meshes:ShoreMeshes|undefined
    try{
      const [source]=await Promise.all([
        arch?request(new URL('../assets/bay-shore.bin',import.meta.url)).then(r=>r.arrayBuffer()):undefined,
        ...urls.map(async(url,i)=>{
          const bitmap=await createImageBitmap(await (await request(url)).blob(),{colorSpaceConversion:'none'})
          if(signal.aborted){bitmap.close();return}
          const map=maps[i]=new Texture(bitmap)
          map.flipY=false
          if(i%2===0)map.colorSpace=SRGBColorSpace
          map.wrapS=map.wrapT=RepeatWrapping
          map.needsUpdate=true
        }),
      ])
      if(signal.aborted)return
      if(source)meshes=shoreMeshes(source)
    }catch{
      dispose()
      return
    }
    if(arch&&meshes)release=arch(meshes,maps)
    else beach?.(maps)
  }
  return {ready:start(),dispose}
}
