import {asset as readAsset,imageAsset,thumbnail} from './first-assets'
import {opening,detail as loadDetail} from './preload'
import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, InstancedBufferAttribute,
  InstancedMesh, Matrix4, MeshBasicNodeMaterial, SRGBColorSpace, Texture, TorusGeometry, Uint16BufferAttribute,
  type Node, type Object3D, type Scene, Vector3 } from 'three/webgpu'
import { attribute, cameraPosition, cameraViewMatrix, float, mix, normalMap, normalWorldGeometry, positionGeometry,
  positionWorld, texture, vec3, wgslFn } from 'three/tsl'
import type { createHullContact } from '../src'
import type { CargoAsset } from './cargo-assets'

type Kind=NonNullable<CargoAsset['model']>['kind']
interface Body {
  asset:CargoAsset
  root:Object3D
  line?:{id:number}
  plane:{x:number;z:number;h:number;dx:number;dz:number}
}

// Two indexed LODs. Each vertex holds SNORM16 position (metres), normal and UV.
function decode(buffer:ArrayBuffer){
  const words=new Uint16Array(buffer)
  let offset=0
  function level(){
    const count=words[offset++],length=words[offset++]
    const data=new Int16Array(buffer,offset*2,count*8)
    offset+=data.length
    const geometry=new BufferGeometry()
    function stream(name:string,start:number,width:number){
      const values=Float32Array.from({length:width*count},(_,i)=>data[8*Math.floor(i/width)+start+i%width]/32767)
      geometry.setAttribute(name,new Float32BufferAttribute(values,width))
    }
    stream('position',0,3)
    stream('normal',3,3)
    stream('uv',6,2)
    const indices=words.subarray(offset,offset+length)
    if(!length||length%3||indices.length!==length||indices.some(i=>i>=count))throw Error('Invalid cargo mesh')
    geometry.setIndex(new Uint16BufferAttribute(indices,1))
    offset+=length
    return geometry
  }
  return [level(),level()]
}

// Static URLs let Vite resolve each file without eager glob imports.
const files={
  crate:[
    new URL('./assets/cargo-crate.bin',import.meta.url),
    new URL('./assets/cargo-crate.webp',import.meta.url),
    new URL('./assets/cargo-crate-surface.webp',import.meta.url),
  ],
  barrel:[
    new URL('./assets/cargo-barrel.bin',import.meta.url),
    new URL('./assets/cargo-barrel.webp',import.meta.url),
    new URL('./assets/cargo-barrel-surface.webp',import.meta.url),
  ],
  ring:[
    new URL('./assets/cargo-ring.bin',import.meta.url),
    new URL('./assets/cargo-ring.webp',import.meta.url),
    new URL('./assets/cargo-ring-surface.webp',import.meta.url),
  ],
}

async function load(kind:Kind,signal:AbortSignal,small=false){
  const [geometry,albedo,normal]=files[kind]
  const mesh=async()=>{
    const response=await readAsset(geometry,signal)
    if(!response.ok)throw Error(response.statusText)
    return decode(await response.arrayBuffer())
  }
  const image=(url:URL)=>imageAsset(url,small?thumbnail(url):undefined)
  const [levels,diffuse,detail]=await Promise.all([mesh(),image(albedo),image(normal)])
  const color=new Texture(diffuse),surface=new Texture(detail)
  color.colorSpace=SRGBColorSpace
  color.needsUpdate=surface.needsUpdate=true
  return {levels,color,surface}
}

const finish=wgslFn(`fn cargoFinish(p:vec3f,q:vec3f,n:vec3f,eye:vec3f,sun:vec3f,base:vec3f,rough:f32,
    plane:vec4f,seed:f32,buoy:f32,cask:f32)->vec3f{
  let view=normalize(eye-p);
  let wear=fract(seed*13.43);
  let marks=sin(38.*q.z+seed*60.+11.*q.x)*sin(24.*q.x+q.y*37.);
  let bleach=smoothstep(.47,.95,wear+.23*marks);
  let value=mix(.76,1.28,seed);
  let tint=mix(vec3f(1.04,.97,.82),vec3f(.85,1.09,1.24),fract(8.13*seed));
  let grain=dot(base,vec3f(.35,.55,.10));
  let faded=mix(base*tint,vec3f(grain*1.45),bleach*mix(.42,.15,buoy));
  // Paired hoops on the source cask, measured in its unscaled coordinates.
  let y=abs(q.y+.017);
  let band=min(abs(y-.163),min(abs(y-.314),abs(y-.393)));
  let hoop=cask*(1.-smoothstep(.017,.026,band));
  let albedo=value*faded*mix(1.48,1.20,buoy)*mix(vec3f(1.),vec3f(.23,.30,.39),hoop);
  // Same instantaneous water plane as the float. The contact layer adds
  // its time-dependent wet film and beads above this saturated region.
  let height=dot(plane,vec4f(p,1.));
  let streak=sin(119.*(q.x+.53*q.z)+1.26*sin(215.*q.z)+sin(11.*q.y+seed));
  let wet=.34+.66*(1.-smoothstep(-.018,.21+.19*wear,height+.069*streak+.02*marks));
  let ray=reflect(-view,n);
  let sky=mix(vec3f(.054,.096,.097),vec3f(.72,.83,1.),smoothstep(-.18,.23,ray.y))
    +vec3f(2.3,1.19,.41)*pow(saturate(dot(ray,sun)),13.);
  let fresnel=pow(1.-saturate(abs(dot(view,n))),5.);
  let gloss=mix(.33+.22*hoop,1.31,wet)*(1.15-.6*rough);
  let shine=pow(saturate(dot(ray,sun)),mix(86.,18.,rough));
  let dome=mix(vec3f(.11,.14,.16),vec3f(.66,.7,.83),.5+.5*n.y);
  let key=vec3f(1.51,.91,.43)*saturate(dot(n,sun));
  let color=albedo*(dome+key)*(1.-.44*wet)+gloss*(2.2*shine*vec3f(1.,.68,.41)+sky*(.046+.73*fresnel));
  return mix(color,vec3f(.31,.38,.42),1.-exp(-.003*max(0.,distance(p,eye)-5.)));
}`)

export function cargoModels(scene:Scene,bodies:Body[],sun:Node<'vec3'>,contact?:ReturnType<typeof createHullContact>){
  let disposed=false
  const matrix=new Matrix4(),assetScale=new Vector3()
  function group(kind:Kind,placeholder:BufferGeometry,tint:[number,number,number]){
    const copies=bodies.filter(b=>b.asset.model?.kind===kind)
    function batch(geometry:BufferGeometry,material:MeshBasicNodeMaterial){
      const info=new InstancedBufferAttribute(new Float32Array(copies.length*2),2)
      const plane=new InstancedBufferAttribute(new Float32Array(copies.length*4),4)
      geometry.setAttribute('cargoInfo',info)
      geometry.setAttribute('cargoPlane',plane)
      const mesh=new InstancedMesh(geometry,material,copies.length)
      mesh.name='Spilled cargo'
      mesh.frustumCulled=false
      scene.add(mesh)
      return {mesh,info,plane}
    }
    function paint(maps?:Awaited<ReturnType<typeof load>>){
      const material=new MeshBasicNodeMaterial()
      const info=attribute('cargoInfo','vec2'),detail=maps&&texture(maps.surface)
      const normal=detail?normalMap(vec3(detail.xy,1)).transformNormalByInverseViewMatrix(cameraViewMatrix):normalWorldGeometry
      const base=maps?texture(maps.color).rgb:vec3(...tint)
      const color=finish(positionWorld,positionGeometry,normal,cameraPosition,sun,base,detail?.z??float(.8),
        attribute('cargoPlane','vec4'),info.y,float(Number(kind==='ring')),float(Number(kind==='barrel'))) as Node<'vec3'>
      material.colorNode=contact?mix(color,contact.paint(color,info.x.round()),.68):color
      return material
    }
    let material=paint(),batches=[batch(placeholder,material)]
    function dispose(){
      material.dispose()
      for(const {mesh} of batches){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.dispose()
      }
    }
    let textures:Texture[]=[]
    const controller=new AbortController()
    function apply(maps:Awaited<ReturnType<typeof load>>){
      if(disposed)return
      dispose()
      for(const texture of textures)texture.dispose()
      textures=[maps.color,maps.surface]
      material=paint(maps)
      batches=maps.levels.map(level=>batch(level,material))
    }
    if(thumbnail(files[kind][1]))opening(load(kind,controller.signal,true).then(apply,()=>{}))
    const ready=loadDetail(()=>load(kind,controller.signal)).then(apply,()=>{})
    return {
      ready,update(eye:Vector3){
        for(const {mesh} of batches)mesh.count=0
        for(let i=0;i<copies.length;i++){
          const {root,line,asset,plane:p}=copies[i],scale=asset.model!.scale
          const near=root.position.distanceToSquared(eye)<(10*scale)**2
          const {mesh,info,plane}=batches[near?0:1]??batches[0]
          const id=mesh.count++
          mesh.setMatrixAt(id,matrix.compose(root.position,root.quaternion,assetScale.setScalar(scale)))
          info.setXY(id,line?.id??-1,((i+1)*.618034)%1)
          plane.setXYZW(id,-p.dx,1,-p.dz,p.dx*p.x+p.dz*p.z-p.h)
        }
        for(const {mesh,info,plane} of batches){
          mesh.visible=mesh.count>0
          mesh.instanceMatrix.needsUpdate=info.needsUpdate=plane.needsUpdate=true
        }
      },
      dispose(){controller.abort();dispose();for(const map of textures)map.dispose()},
    }
  }
  const groups=[
    group('barrel',new CylinderGeometry(.35,.35,.9,24),[.13,.064,.024]),
    group('crate',new BoxGeometry(.70,.34,.39),[.16,.083,.032]),
    group('ring',new TorusGeometry(.304,.076,10,32).rotateX(-Math.PI/2),[.45,.03,.016]),
  ]
  return {
    ready:Promise.all(groups.map(g=>g.ready)),
    update(eye:Vector3){for(const g of groups)g.update(eye)},
    dispose(){disposed=true;for(const g of groups)g.dispose()},
  }
}
