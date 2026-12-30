import {meshStream} from './mesh-stream'
import {asset,required,sample} from './first-assets'
import {opening,detail as loadDetail} from './preload'
import {
  Box3, BufferAttribute, Color, DataTexture, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry,
  LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicNodeMaterial, Sphere, SRGBColorSpace, Vector3,
  type BufferGeometry, type Node, type Object3D,
} from 'three/webgpu'
import {attribute,cameraPosition,positionGeometry,positionWorld,texture,uniform,uv,wgslFn} from 'three/tsl'
import {fullResolution} from './dive-quality'

export type Species='island'|'pachira'|'sumac'|'scrub'|'fern'|'fir'
export interface Plant {
  kind:Species
  root:Vector3
  height:number
  /** Width multiplier relative to the natural spread. */
  width?:number
  yaw?:number
  lean?:number
  /** Linear multiplier for the foliage only. */
  tint?:Color
  /** Closest viewing distance in metres along the shot. */
  distance?:number
  /** Keep the back rows of a dense stand on lighter meshes. */
  minLevel?:1|2
}

interface Climate {
  sun?:Vector3
  key?:Color
  fill?:Color
  haze?:Color
  density?:number
  clear?:number
  high?:boolean
}

const wind=wgslFn(`fn canopyMotion(q:vec3f,root:vec4f,pose:vec4f,t:f32)->vec3f{
  let r=q.xz*pose.x;
  let off=vec2f(r.x-q.z*pose.y,r.y+q.x*pose.y);
  let branch=dot(off,vec2f(11.4,7.3))+q.y*4.1;
  let phase=dot(root.xz,vec2f(.63,.37));
  let gust=sin(phase-1.46*t)+.39*sin(.6*phase-2.27*t);
  let bend=q.y*q.y*(pose.zw+.009*gust*vec2f(1.,.29));
  let fan=.013*sin(phase+branch-2.58*t);
  let flutter=.003*sin(5.81*t+12.7*branch+phase);
  let a=min(.45,length(off))*(fan+flutter)*smoothstep(.01,.24,q.y);
  return root.xyz+root.w*(vec3f(off.x+bend.x,q.y,off.y+bend.y)+a*vec3f(1.,-.56,.44));
}`)

const canopy=wgslFn(`fn canopyLight(p:vec3f,eye:vec3f,root:vec4f,tint:vec3f,ao:f32,sample0:vec4f,
    sun:vec3f,key:vec3f,fill:vec3f,haze:vec3f,density:f32,clear:f32)->vec3f{
  let texel=sample0.rgb/max(.04,sample0.a);
  let v=normalize(eye-p);
  let face=cross(dpdx(p),dpdy(p));
  let n=face*inverseSqrt(max(1e-18,dot(face,face)))*sign(dot(v,face));
  let leaf=smoothstep(.89,1.21,texel.g/max(.001,texel.r));
  let q=(p-root.xyz)/root.w;
  let crown=normalize(vec3f(q.x,.31*(q.y-.49),q.z)+vec3f(.0001));
  let rim=pow(saturate(dot(-v,sun)),6.);
  let nl=dot(n,sun);
  let exposure=saturate(.48+.56*dot(crown,sun)+.34*(q.y-.5));
  let direct=max(0.,nl)+leaf*(.19+.46*max(0.,-nl)+.54*rim);
  let light=fill*(.8+.2*n.y)+key*direct*(.15+.99*exposure);
  let pigment=texel*mix(vec3f(.86),tint,leaf);
  let lit=pigment*light*ao*(.41+.69*smoothstep(.0,.62,q.y));
  let d=max(0.,distance(eye,p)-clear);
  return mix(lit,haze,1.-exp(-density*d));
}`)

// Normalized signed shorts hold XYZ, UV and sky visibility. The index
// stream for each level is local so it can be uploaded without copying.
export function plantGeometry(data:ArrayBuffer,level:number){
  let offset=0
  for(let i=0;i<3;i++){
    const view=new DataView(data,offset,8)
    const n=view.getUint32(0,true),faces=view.getUint32(4,true)
    offset+=8
    const vertices=new Int16Array(data,offset,n*6)
    offset+=vertices.byteLength
    const ids=new Uint16Array(data,offset,faces*3)
    offset+=ids.byteLength
    if(i!==level)continue
    const p=new Float32Array(n*3),st=new Float32Array(n*2),occlusion=new Float32Array(n)
    for(let j=0;j<n;j++){
      for(let k=0;k<3;k++)p[3*j+k]=vertices[6*j+k]*2/32767
      st[2*j]=vertices[6*j+3]/32767
      st[2*j+1]=vertices[6*j+4]/32767
      occlusion[j]=vertices[6*j+5]/32767
    }
    const g=new InstancedBufferGeometry()
    g.setAttribute('position',new BufferAttribute(p,3))
    g.setAttribute('uv',new BufferAttribute(st,2))
    g.setAttribute('skyAccess',new BufferAttribute(occlusion,1))
    g.setIndex(new BufferAttribute(ids,1))
    return g
  }
  throw RangeError('Invalid plant detail')
}

// Filter *covered* radiance in linear space. Unassociate only after the
// trilinear lookup so transparent texels never contribute a black fringe.
async function leafMap(blob:Blob){
  const image=await createImageBitmap(blob,{colorSpaceConversion:'none'})
  const {width,height}=image
  // Some WebKit versions expose OffscreenCanvas without a usable 2D
  // context. Foliage decoding runs on the main thread in either case.
  let ctx:CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D|null=null
  try{
    if(typeof OffscreenCanvas!=='undefined')ctx=new OffscreenCanvas(width,height).getContext('2d')
  }catch{}
  if(!ctx){
    const canvas=document.createElement('canvas')
    canvas.width=width
    canvas.height=height
    ctx=canvas.getContext('2d')
  }
  try{
    if(!ctx)throw Error('Could not decode plant atlas')
    ctx.drawImage(image,0,0)
  }finally{image.close()}
  const rgba=ctx.getImageData(0,0,width,height).data
  const lut=coverage??=coverageTable()
  for(let i=0;i<rgba.length;i+=4){
    const a=rgba[i+3]
    if(a===255)continue
    rgba[i]=lut[256*rgba[i]+a]
    rgba[i+1]=lut[256*rgba[i+1]+a]
    rgba[i+2]=lut[256*rgba[i+2]+a]
  }
  const map=new DataTexture(new Uint8Array(rgba.buffer),width,height)
  map.colorSpace=SRGBColorSpace
  map.magFilter=LinearFilter
  map.minFilter=LinearMipmapLinearFilter
  map.generateMipmaps=true
  map.needsUpdate=true
  return map
}

let coverage:Uint8Array|undefined
function coverageTable(){
  const lut=new Uint8Array(65536)
  for(let c=0;c<256;c++){
    const u=c/255,linear=u<.04045?u/12.92:((u+.055)/1.055)**2.4
    for(let a=0;a<256;a++){
      const l=linear*a/255
      lut[256*c+a]=Math.round(255*(l<=.0031308?12.92*l:1.055*l**(1/2.4)-.055))
    }
  }
  return lut
}

function instances(g:InstancedBufferGeometry,plants:Plant[]){
  const roots=new InstancedBufferAttribute(new Float32Array(plants.length*4),4)
  const poses=new InstancedBufferAttribute(new Float32Array(plants.length*4),4)
  const tints=new InstancedBufferAttribute(new Float32Array(plants.length*3),3)
  let seed=7987
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  plants.forEach(({root,height,yaw,width,tint,kind},i)=>{
    const a=yaw??rand()*6.283
    const lean=kind==='fir'?.094:.24
    const w=(width??1)*(.86+.29*rand())
    roots.setXYZW(i,root.x,root.y,root.z,height)
    poses.setXYZW(i,w*Math.cos(a),w*Math.sin(a),lean*(rand()-.42),lean*(rand()-.5))
    if(plants[i].lean!==undefined)poses.setZ(i,plants[i].lean!)
    const hue=rand()-.5,k=.71+.59*rand()
    tints.setXYZ(i,(tint?.r??1)*k*(1+.6*hue),(tint?.g??1)*k,(tint?.b??1)*k*(1-.68*hue))
  })
  g.instanceCount=plants.length
  g.setAttribute('plantRoot',roots)
  g.setAttribute('plantPose',poses)
  g.setAttribute('plantTint',tints)
}

// Partition the dense levels only. Each camera (including the reflection)
// can skip whole stands without rewriting instance buffers between passes.
// Assign poses before partitioning so the seed and all silhouettes survive.
export function plantTiles(source:InstancedBufferGeometry,plants:Plant[]){
  instances(source,plants)
  const p=source.attributes.position,pose=source.attributes.plantPose
  const split=plants.length*p.count>86000
  let width=0
  for(let i=0;i<p.count;i++)width=Math.max(width,Math.hypot(p.getX(i),p.getZ(i)))
  source.computeBoundingBox()
  const {min,max}=source.boundingBox!
  const groups=new Map<number,number[]>()
  plants.forEach(({root},i)=>{
    const key=split?Math.floor(root.x/12)+4096*Math.floor(root.z/12):0
    if(!groups.has(key))groups.set(key,[])
    groups.get(key)!.push(i)
  })
  return Array.from(groups.values(),ids=>{
    const g=new InstancedBufferGeometry()
    g.instanceCount=ids.length
    g.setIndex(source.index)
    for(const [name,a] of Object.entries(source.attributes)){
      if(a instanceof InstancedBufferAttribute){
        const target=new InstancedBufferAttribute(new Float32Array(ids.length*a.itemSize),a.itemSize)
        ids.forEach((i,k)=>target.copyAt(k,a,i))
        g.setAttribute(name,target)
      }else g.setAttribute(name,a)
    }
    const bounds=new Box3(),v=new Vector3()
    for(const i of ids){
      const {root,height:h}=plants[i]
      const scale=Math.hypot(pose.getX(i),pose.getY(i))
      // The outermost branch can move by the static lean, .013 of
      // the height in a gust and .008 from the two flutter terms.
      const lean=Math.max(Math.abs(pose.getZ(i)),Math.abs(pose.getW(i)))
      const r=h*(width*scale+(lean+.014)*max.y**2+.009)
      bounds.expandByPoint(v.set(root.x-r,root.y+h*(min.y-.01),root.z-r))
      bounds.expandByPoint(v.set(root.x+r,root.y+h*(max.y+.01),root.z+r))
    }
    g.boundingBox=bounds
    g.boundingSphere=bounds.getBoundingSphere(new Sphere())
    return g
  })
}

/** Parent coordinates are metres, Y up. Pin detail to the closest view of
 * each stand so a dolly, a cut or a mirror camera cannot pop the canopy. */
export function createPlants(parent:Object3D,plants:Plant[],climate:Climate={}){
  const high=climate.high??fullResolution(true)
  const groups=new Map<Species,Plant[][]>()
  for(const plant of plants){
    const {root,height,kind}=plant
    const d=plant.distance??Math.hypot(root.x,root.z)
    const size=height/Math.max(1,d)*(high?1:.43)
    const lod=Math.max(plant.minLevel??0,size>.16?0:size>.052?1:2)
    if(!groups.has(kind))groups.set(kind,[[],[],[]])
    groups.get(kind)![lod].push(plant)
  }
  const light={
    sun:uniform((climate.sun??new Vector3(-.6,.64,-.48)).clone().normalize()),
    key:uniform(climate.key??new Color(1.72,1.56,1.17)),
    fill:uniform(climate.fill??new Color(.34,.47,.59)),
    haze:uniform(climate.haze??new Color(.57,.8,.86)),
    density:uniform(climate.density??.005),clear:uniform(climate.clear??14),
  }
  const meshes:Mesh<InstancedBufferGeometry,MeshBasicNodeMaterial>[]=[]
  const materials:MeshBasicNodeMaterial[]=[]
  const maps:DataTexture[]=[]
  const controller=new AbortController()
  const {signal}=controller
  const time=uniform(0)
  async function request(url:URL){
    const r=await asset(url,signal)
    if(!r.ok)throw Error('Missing plant asset '+url)
    return r
  }
  async function load(kind:Species,batches:Plant[][]){
    if(typeof window==='undefined')return
    const card=sample(kind),leaves=sample('flora-'+kind+'-far')
    const url=new URL(`./assets/flora-${kind}.bin`,import.meta.url)
    const geometry=request(url).then(r=>r.arrayBuffer()).then(data=>meshStream(data,'plant'))
    const nearMap=batches[0].length||batches[1].length?atlas(false):null
    const stand:typeof meshes=[]
    if(required(url)&&nearMap&&leaves){
      opening(Promise.all([geometry,nearMap,leafMap(leaves)]).then(([data,near,far])=>{
        if(signal.aborted){far.dispose();return}
        maps.push(far)
        draw(data,batches,near,far,stand,false)
        meshes.push(...stand)
      }))
    }else if(card&&leaves){
      opening(Promise.all([card.arrayBuffer(),leafMap(leaves)]).then(([data,map])=>{
        if(signal.aborted){map.dispose();return}
        maps.push(map)
        draw(data,[[],[],batches.flat()],null,map,stand,true)
        meshes.push(...stand)
      }))
    }
    const [data,near,far]=await loadDetail(()=>Promise.all([
      geometry,nearMap,
      batches[2].length?atlas(true):null,
    ]))
    async function atlas(far:boolean){
      const name=kind+(far?'-far':'')
      const response=await request(new URL(`./assets/flora-${name}.webp`,import.meta.url))
      const map=await leafMap(await response.blob())
      if(signal.aborted)map.dispose()
      else maps.push(map)
      return map
    }
    if(signal.aborted)return
    for(const mesh of stand){
      mesh.removeFromParent()
      mesh.geometry.dispose()
      meshes.splice(meshes.indexOf(mesh),1)
    }
    for(const material of new Set(stand.map(mesh=>mesh.material))){
      materials.splice(materials.indexOf(material),1)
      material.dispose()
    }
    draw(data,batches,near,far,meshes,false)

    function draw(data:ArrayBuffer,levels:Plant[][],near:DataTexture|null,far:DataTexture|null,
      target:typeof meshes,preview:boolean){
      levels.forEach((batch,level)=>{
        if(!batch.length)return
        const g=plantGeometry(data,preview?0:level)
        const root=attribute('plantRoot','vec4')
        const leaf=texture((level===2?far:near)!,uv())
        const material=new MeshBasicNodeMaterial({side:DoubleSide,alphaTest:.24,alphaToCoverage:true})
        material.positionNode=wind({q:positionGeometry,root,pose:attribute('plantPose','vec4'),t:time}) as Node<'vec3'>
        material.colorNode=canopy({p:positionWorld,eye:cameraPosition,root,tint:attribute('plantTint','vec3'),
          ao:attribute('skyAccess','float'),sample0:leaf,...light}) as Node<'vec3'>
        material.opacityNode=leaf.a
        materials.push(material)
        for(const tile of plantTiles(g,batch)){
          const mesh=new Mesh(tile,material)
          mesh.name=kind+' foliage '+level
          target.push(mesh)
          parent.add(mesh)
        }
      })
    }
  }
  const ready=Promise.all(Array.from(groups,([kind,batches])=>load(kind,batches)))
    .then(()=>{},error=>{if(!signal.aborted)throw error})
  return {ready,update(t:number){time.value=t},dispose(){
    controller.abort()
    for(const mesh of meshes){
      mesh.removeFromParent()
      mesh.geometry.dispose()
    }
    for(const material of materials)material.dispose()
    for(const map of maps)map.dispose()
    meshes.length=materials.length=maps.length=0
  }}
}

// For static, vertex-lit terrain. Bin the contact patches so even a dense
// bank only tests nearby roots. Slope receivers above the crown stay lit.
export function shadePlants(land:BufferGeometry,plants:Plant[],sun:Vector3){
  const patches=new Map<number,number[][]>()
  function patch(x:number,y:number,z:number,r:number,h:number,depth:number){
    const mark=[x,y,z,1/(r*r),h,depth]
    for(let i=Math.floor((x-r)/2);i<=(x+r)/2;i++)for(let j=Math.floor((z-r)/2);j<=(z+r)/2;j++){
      const key=i+j*4096
      if(!patches.has(key))patches.set(key,[])
      patches.get(key)!.push(mark)
    }
  }
  for(const {root:p,height:h,width=1,kind} of plants){
    const r=width*h*(kind==='fern'?.88:kind==='fir'?.22:.39)
    patch(p.x,p.y,p.z,.79*r,h*.45,.76)
    patch(p.x-sun.x*h*.37,p.y,p.z-sun.z*h*.37,r,h,.59)
  }
  const {position:p,color:c}=land.attributes
  for(let k=0;k<p.count;k++){
    const x=p.getX(k),y=p.getY(k),z=p.getZ(k)
    const bin=patches.get(Math.floor(x/2)+4096*Math.floor(z/2))
    if(!bin)continue
    let shade=1
    for(let i=0;i<bin.length;i++){
      const mark=bin[i]
      const r2=((x-mark[0])**2+(z-mark[2])**2)*mark[3]+((y-mark[1])/mark[4])**2
      if(r2<1)shade=Math.min(shade,1-mark[5]*(1-r2)**2)
    }
    c.setXYZ(k,c.getX(k)*shade,c.getY(k)*shade,c.getZ(k)*shade)
  }
}
