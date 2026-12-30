import {asset,sample} from './first-assets'
import {detail as loadDetail} from './preload'
import {BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicNodeMaterial, RepeatWrapping,
  SRGBColorSpace, Texture, type Group, type Node} from 'three/webgpu'
import {cameraPosition, cameraViewMatrix, float, normalMap, positionGeometry, positionWorld,
  texture, uniform, uv, vec3, wgslFn} from 'three/tsl'
import type {createBluewater} from '../src'
import {frothTexture} from '../src/spectral/froth'
import {gelcoat} from './vessel-paint'
import {draftLine} from './galleon-motion'

const parts=['aft','rigging','details','hull','deck','interior','sails']
async function maps(name:string,signal:AbortSignal,small?:Blob){
  const response=small?new Response(small):await asset(new URL(`./assets/galleon-${name}.webp`,import.meta.url),signal)
  const image=await createImageBitmap(await response.blob(),{colorSpaceConversion:'none'})
  if(signal.aborted){image.close();throw signal.reason}
  const map=new Texture(image)
  map.wrapS=map.wrapT=RepeatWrapping
  map.anisotropy=8
  map.needsUpdate=true
  return map
}

// Both streams retain the model's signed 16-bit values. Components are
// delta-coded with the low and high bytes separated for gzip. A nonzero
// position reference reuses a recent vertex across a UV or normal seam.
async function unpack(data:ArrayBuffer){
  const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))
  const buffer=await new Response(stream).arrayBuffer()
  const view=new DataView(buffer)
  let cursor=0
  function take(length:number){
    const bytes=new Uint8Array(buffer,cursor,length)
    cursor+=length
    return bytes
  }
  function word(){
    const value=view.getUint32(cursor,true)
    cursor+=4
    return value
  }
  function attribute(count:number,width:number,unit:number,back?:Uint8Array){
    const values=new Float32Array(width*(back?.length??count))
    for(let axis=0;axis<width;axis++){
      const low=take(count),high=take(count)
      let value=0,index=0
      for(let i=0;i<values.length/width;i++){
        const distance=back?.[i]
        if(distance)values[i*width+axis]=values[(i-distance)*width+axis]
        else{
          const code=low[index]|high[index]<<8
          index++
          const delta=(code>>>1)^-(code&1)
          value=(value+delta)<<16>>16
          values[i*width+axis]=value/unit
        }
      }
    }
    return new BufferAttribute(values,width)
  }
  return {word,take,attribute}
}

export async function decodeShip(compressed:ArrayBuffer){
  const {MeshoptDecoder:decoder}=await import('three/addons/libs/meshopt_decoder.module.js')
  const {word,take,attribute}=await unpack(compressed)
  await decoder.ready
  return parts.map(part=>{
    const count=word(),length=word(),unique=word(),size=word()
    const indices=new Uint32Array(length)
    decoder.decodeIndexBuffer(new Uint8Array(indices.buffer),length,4,take(size))
    const geometry=new BufferGeometry()
    geometry.setIndex(new BufferAttribute(indices,1))
    geometry.setAttribute('position',attribute(unique,3,1000,take(count)))
    geometry.setAttribute('uv',attribute(count,2,part==='rigging'?4096:30000))
    return geometry
  })
}

export async function finishShip(geometry:BufferGeometry[],compressed:ArrayBuffer){
  installNormals(geometry,await unpack(compressed))
}

function installNormals(geometry:BufferGeometry[],{attribute}:Awaited<ReturnType<typeof unpack>>){
  geometry.forEach(g=>{
    const count=g.attributes.position.count
    const normal=attribute(count,3,32767)
    if(g.attributes.normal){
      g.attributes.normal.array.set(normal.array)
      g.attributes.normal.needsUpdate=true
    }else g.setAttribute('normal',normal)
  })
}

const finish=wgslFn(`fn shipLight(p:vec3f,q:vec3f,n:vec3f,eye:vec3f,sun:vec3f,key:vec3f,
  base:vec3f,rough:f32,cloth:f32,lit:f32,t:f32,wood:f32,deck:f32,noise:texture_2d<f32>,smp:sampler)->vec3f{
  let v=normalize(eye-p);
  let ray=reflect(-v,n);
  let wet=1.-smoothstep(1.,6.,q.y);
  let dusk=smoothstep(.39,.65,key.r)*(1.-smoothstep(.16,.34,sun.y));
  let sunward=pow(saturate(dot(-v,sun)),6.);
  let sky=smoothstep(-.18,.81,ray.y);
  let gloss=pow(saturate(dot(ray,sun)),mix(170.,22.,rough));
  let spec=(.018+.27*pow(1.-saturate(dot(n,v)),4.))*(1.-.79*rough);
  let wrap=.19+.81*saturate(n.y*.6+.38);
  let ambient=mix(vec3f(.32,.43,.55),vec3f(.33,.22,.18),dusk);
  let light=ambient*wrap*(.83+.17*lit)+key*lit*saturate(dot(n,sun));
  let rim=pow(saturate(dot(ray,sun)),9.);
  // Water clings to the strakes in narrow rivulets. The envelope
  // stays fixed in wood space while highlights travel down the film.
  let st=vec2f(q.z+.14*q.x+.027*sin(q.y*2.8+q.x),q.y);
  let channels=textureSample(noise,smp,st*vec2f(.54,.042)).rg;
  let flow=textureSample(noise,smp,(st+vec2f(.08*channels.y,2.42*t))*vec2f(.76,.28)).rg;
  let runs=smoothstep(.58,.86,channels.x+.32*(flow.y-.43));
  let leak=wood*wet*runs*smoothstep(.24,.81,flow.x)*(.24+.62*rim);
  let glaze=spec*(ambient*sky+lit*key*(gloss*13.2+rim*1.47));
  let edge=pow(1.-saturate(dot(n,v)),5.)*pow(saturate(dot(-v,sun)),8.);
  let bead=key*edge*(.17+.72*lit)*(.38+.62*flow.x);
  // The waist boards share one broad UV island. Keep the worn
  // timber and add staggered butt joints and recessed caulking.
  let board=floor(q.x*3.8);
  let across=abs(fract(q.x*3.8)-.5)*.264;
  let along=abs(fract(q.z*.29+board*.381)-.5)*3.45;
  let joint=smoothstep(.002,.008,min(across,along));
  let grain=textureSample(noise,smp,q.xz*vec2f(2.7,.19)).xy;
  let oak=(base*1.71+vec3f(.136,.079,.045)*(.57+grain.y))*(.93+.11*sin(board*39.));
  let timber=oak*light+ambient*sky*(.028+.093*grain.x)+glaze*.7;
  let boards=timber*(.22+.78*joint);
  let sole=deck*(1.-smoothstep(.012,.03,abs(q.y-2.98)));
  let paint=base*light*(1.-.46*wet)+glaze+bead+leak*(ambient+key)*.23;
  let film=topsides(paint,q,p,n,v,t,q.y-1.05,3.6,ambient*.72,vec3f(.022,.081,.09));
  let hull=mix(paint,film,wood*(.24+.37*wet));
  // Light lost through wet canvas and its doubled seams. Darken the
  // lee of the mast, where the spar interrupts transmission.
  let pole=abs(q.x-.61*sin(q.y*.58));
  let seam=abs(fract(1.37*q.x+.058*sin(q.y*2.))-.5);
  let panel=.77+.19*smoothstep(.011,.041,seam);
  let shadow=.64+.36*smoothstep(.13,.91,pole);
  let transmission=key*mix(vec3f(2.18,1.76,1.33),vec3f(1.),dusk)*(.28+.72*lit)*(.12+3.5*pow(abs(dot(n,sun)),1.71))*(.51+sunward*.89);
  let sail=base*(light*.63+transmission*vec3f(1.26,1.12,.87)*shadow)*panel;
  let haze=mix(vec3f(.21,.29,.36),vec3f(.61,.31,.16),dusk);
  let extinction=.00058+.00073*wet;
  return mix(mix(mix(hull,boards,sole),sail,cloth),haze,1.-exp(-length(eye-p)*extinction));
}`,[gelcoat])

// Atlas windows on the transom and quarter galleries. Use the painted
// glazing bars as a transmission mask to keep the actual leadwork dark.
const lantern=wgslFn(`fn galleryLight(st:vec2f,base:vec3f,q:vec3f,t:f32)->vec3f{
  let p=vec2f(st.x,1.-st.y)*640.;
  let pane=(all(abs(p-vec2f(162.,125.))<vec2f(20.,28.)) ||
    all(abs(p-vec2f(549.,111.))<vec2f(17.,27.)) ||
    all(abs(p-vec2f(559.,166.))<vec2f(28.,17.)) ||
    all(abs(p-vec2f(549.,235.))<vec2f(18.,18.)) ||
    length((p-vec2f(549.,218.))/vec2f(17.,18.))<1. ||
    all(abs(p-vec2f(606.,464.))<vec2f(19.,26.)));
  let glass=smoothstep(.002,.012,base.b-base.r)*(1.-smoothstep(.02,.057,base.r));
  let room=floor(q.x+.5)+floor(q.y)*8.;
  let light=1.6+.83*sin(room*17.5)+.16*sin(t*5.3+room)+.09*sin(12.*t);
  let bars=abs(fract(q.xy*vec2f(5.,4.))-.5);
  let grid=.28+.72*smoothstep(.03,.12,min(bars.x,bars.y));
  return vec3f(2.8,.94,.164)*select(0.,light*glass*grid,pane);
}`)

const billow=wgslFn(`fn fillSails(q:vec3f,t:f32,slam:f32)->vec3f{
  let spar=select(select(-11.3,-1.43,q.z> -6.),9.47,q.z>5.);
  let free=smoothstep(.14,1.6,q.z-spar)*(1.-smoothstep(16.,18.,q.z));
  let gust=sin(t*3.1+q.y*.7)+.53*sin(t*4.17-q.x*.61);
  let ripple=sin(t*14.-q.x*3.2+q.y*2.4);
  let wave=sin(18.*t+q.y*2.9-2.2*q.x+gust);
  let release=slam*(.48+.52*wave);
  return q+vec3f(.45+.14*gust-.19*release,.038*ripple+.16*release,
    .23*gust+.048*ripple-.53*release+.068*slam*ripple)*free;
}`)

export function shipModel(root:Group,sea:ReturnType<typeof createBluewater>,lit:Node<'float'>=float(1)){
  const time=uniform(0),slam=uniform(0),froth=frothTexture(),noise=texture(froth)
  const controller=new AbortController(),{signal}=controller
  const textures:Texture[]=[]
  const meshes:Mesh<BufferGeometry,MeshBasicNodeMaterial>[]=[]
  const colour=[0x333331,0x252526,0x4c4034,0x242727,0x746353,0x433931,0xa69b80]
  async function load(name:string,small?:Blob){
    const map=await maps(name,signal,small)
    textures.push(map)
    return map
  }
  const compressed=asset(new URL('./assets/galleon.bin',import.meta.url),signal).then(r=>{
    if(!r.ok)throw Error(r.statusText)
    return r.arrayBuffer()
  })
  const decoded=compressed.then(decodeShip)
  const surfaces=loadDetail(()=>Promise.all([
    asset(new URL('./assets/galleon-surface.bin',import.meta.url),signal).then(r=>r.arrayBuffer()).then(unpack),
    Promise.all(parts.map(part=>Promise.all([load(part),load(part+'-surface')]))),
  ]))
  // Keep the same silhouette, sail motion and shadow casters while the
  // atlases are in flight. The first view must include the hull.
  function painted(i:number,base:Texture,detail:Texture){
    base.colorSpace=SRGBColorSpace
    const m=new MeshBasicNodeMaterial({side:DoubleSide})
    const surface=texture(detail)
    const cloth=parts[i]==='sails'
    const normal=normalMap(vec3(surface.xy,1)).transformNormalByInverseViewMatrix(cameraViewMatrix)
    m.colorNode=finish(positionWorld,positionGeometry,normal,cameraPosition,sea.sky.sun,sea.sky.sunColor,
      texture(base).rgb,surface.z,float(+cloth),lit,time,float(Number(parts[i]==='hull'||parts[i]==='aft')),float(Number(parts[i]==='deck')),noise,noise) as Node<'vec3'>
    if(parts[i]==='aft')m.colorNode=m.colorNode.add(lantern(uv(),texture(base).rgb,positionGeometry,time) as Node<'vec3'>)
    return m
  }
  const paint=Promise.all(parts.map(part=>{
    const small=sample('galleon-'+part)
    const surface=sample('galleon-'+part+'-surface')
    return small&&surface?Promise.all([load(part,small),load(part+'-surface',surface)]):undefined
  }))
  const hull=Promise.all([decoded,paint]).then(([geometry,paint])=>{
    if(signal.aborted){for(const g of geometry)g.dispose();return}
    geometry.forEach((g,i)=>{
      const pair=paint[i]
      if(pair)g.computeVertexNormals()
      const m=pair?painted(i,...pair):new MeshBasicNodeMaterial({side:DoubleSide})
      if(!pair)m.color.setHex(colour[i])
      if(parts[i]==='sails')m.positionNode=billow(positionGeometry,time,slam) as Node<'vec3'>
      const mesh=new Mesh(g,m)
      mesh.name='Pinnace '+parts[i]
      mesh.position.y=-draftLine
      root.add(mesh)
      meshes.push(mesh)
    })
  })
  const ready=Promise.all([hull,surfaces]).then(async([,[attributes,pairs]])=>{
    if(signal.aborted)return
    installNormals(await decoded,attributes)
    meshes.forEach((mesh,i)=>{
      const [base,detail]=pairs[i]
      const m=painted(i,base,detail)
      m.positionNode=mesh.material.positionNode
      mesh.material.dispose()
      mesh.material=m
    })
  }).catch(error=>{if(!signal.aborted)throw error})
  return {time,slam,hull,ready,dispose(){
    controller.abort()
    froth.dispose()
    for(const mesh of meshes){
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
    for(const map of textures){map.dispose();(map.image as ImageBitmap).close()}
  }}
}
