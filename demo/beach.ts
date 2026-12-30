import {meshStream} from './mesh-stream'
import {asset,required} from './first-assets'
import {opening,detail as loadDetail} from './preload'
import {
  BufferAttribute,BufferGeometry,DynamicDrawUsage,Mesh,DataTexture,RedFormat,LinearFilter,SRGBColorSpace,Texture,
  MeshBasicNodeMaterial,PlaneGeometry,type Node,type Scene,Color,Vector3,InstancedMesh,Object3D,DoubleSide,
} from 'three/webgpu'
import { attribute,cameraPosition,positionWorld,wgslFn,texture,uv,normalWorld,uniform } from 'three/tsl'
import {islandPositions,islandCache} from './relief'
import {loadGrains} from './materials/bay-maps'
import { swashColumn } from '../src/swash'
import {createPlants,type Plant} from './plants'
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js'

const sun=new Vector3(-.78,.254,-.637).normalize()
export const breakLight={sun:{direction:sun,color:new Color(1.52,1.4,1.19)},
  deepColor:new Color(.001,.019,.062),shallowColor:new Color(.018,.21,.187),
  scattering:new Color(.036,.457,.30),foam:1}

function islands(scene:Scene){
  const noise=new ImprovedNoise()
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const haze=wgslFn(`fn surfHaze(p:vec3f,n:vec3f,light:vec3f)->vec3f{
    let d=length(p.xz);
    let jungle=vec3f(.014,.053,.051)+vec3f(.081,.099,.043)*saturate(dot(n,light));
    let rock=mix(jungle,vec3f(.086,.13,.176),smoothstep(128.,330.,d));
    let mist=vec3f(.45,.56,.72)+vec3f(.25,.14,.079)*pow(saturate(dot(normalize(p),light)),7.);
    return mix(rock,mist,1.-exp(-d*.0022-.19*exp(-max(0.,p.y)*.18)));
  }`)
  material.colorNode=haze({p:positionWorld,n:normalWorld,light:uniform(sun)}) as Node<'vec3'>
  const positions=islandCache.positions??=islandPositions(noise)
  const grid=new PlaneGeometry(2,2,400,24)
  const meshes=positions.map(points=>{
    const g=new BufferGeometry()
    g.setIndex(grid.index)
    g.setAttribute('position',new BufferAttribute(points,3))
    g.computeVertexNormals()
    const mesh=new Mesh(g,material)
    scene.add(mesh)
    return mesh
  })
  return ()=>{for(const m of meshes){m.removeFromParent();m.geometry.dispose()}material.dispose()}
}

// Project the surveyed crown onto the slope. Each vertex leaves a
// rounded footprint in the height field, so cut faces of the scan do
// not create abrupt depth changes in screen-space refraction.
const width=1024,depth=512
function deposit(heights:Uint8Array,points:Float32Array){
  const ridges=[[.7,1.84,.43,1.41],[-10.3,1.25,.49,-1.27],[12.2,1.6,.53,1.67]]
  for(const [x,z,s,a] of ridges){
    const c=s*Math.cos(a),d=s*Math.sin(a)
    for(let i=0;i<points.length;i+=3){
      const h=points[i+1]*.56
      if(h<=0)continue
      const u=width*.5+24*(x+c*points[i]+d*points[i+2])
      const v=depth*.5+24*(z-d*points[i]+c*points[i+2])
      const r=3+5*h
      for(let j=Math.max(0,Math.ceil(v-r));j<=Math.min(depth-1,v+r);j++){
        for(let k=Math.max(0,Math.ceil(u-r));k<=Math.min(width-1,u+r);k++){
          const lift=h-((k-u)**2+(j-v)**2)/(r*r)
          heights[j*width+k]=Math.max(heights[j*width+k],255*lift)
        }
      }
    }
  }
}

function reef(scene:Scene){
  const heights=new Uint8Array(width*depth)
  const bed=new DataTexture(heights,width,depth,RedFormat)
  bed.minFilter=bed.magFilter=LinearFilter
  bed.needsUpdate=true
  const controller=new AbortController()
  const {signal}=controller
  let release:(()=>void)|undefined
  async function load(){
    if(typeof window==='undefined')return
    const shapeURL=new URL('./assets/surf-reef.bin',import.meta.url)
    const read=async()=>{
      const [shape,albedo]=await Promise.all([
        asset(shapeURL,signal),
        asset(new URL('./assets/surf-reef.webp',import.meta.url),signal),
      ])
      if(!shape.ok||!albedo.ok)return
      const [bytes,blob]=await Promise.all([shape.arrayBuffer().then(data=>meshStream(data,'reef')),albedo.blob()])
      return {bytes,bitmap:await createImageBitmap(blob,{colorSpaceConversion:'none'})}
    }
    const bitmapData=await (required(shapeURL)?opening(read()):loadDetail(read))
    if(!bitmapData)return
    const {bytes,bitmap}=bitmapData
    if(signal.aborted){bitmap.close();return}
    const color=new Texture(bitmap)
    color.flipY=false
    color.colorSpace=SRGBColorSpace
    color.needsUpdate=true
    const data=new Uint16Array(bytes),count=data[0]
    const positions=new Float32Array(3*count),coords=new Float32Array(2*count)
    for(let i=0;i<count;i++){
      const j=1+i*5
      for(let k=0;k<3;k++)positions[i*3+k]=(data[j+k]-32768)/2048
      for(let k=0;k<2;k++)coords[i*2+k]=data[j+3+k]/65535
    }
    const geometry=new BufferGeometry()
    geometry.setAttribute('position',new BufferAttribute(positions,3))
    geometry.setAttribute('uv',new BufferAttribute(coords,2))
    geometry.setIndex(new BufferAttribute(data.subarray(1+count*5),1))
    geometry.computeVertexNormals()
    const stone=wgslFn(`fn surfRock(p:vec3f,n:vec3f,key:vec3f,st:vec2f,boulder:texture_2d<f32>,smp:sampler)->vec3f{
      let base=textureSample(boulder,smp,st).rgb;
      let light=vec3f(.38,.46,.56)*(.7+.3*n.y)+vec3f(1.39,1.14,.79)*saturate(dot(n,key));
      let wet=.46+.54*smoothstep(.04,.48,p.y+base.r*.29);
      let surface=base*light*wet;
      let bed=smoothstep(-.15,-.025,p.y);
      // A sand veneer fills the low pockets where the rock meets the bed.
      let relief=p.y-.16*(p.z-6.)+.076*(base.r-.24);
      let sand=vec3f(.31,.25,.17)*(.94+.09*n.y);
      let reef=mix(sand,vec3f(.021,.072,.055)+surface*1.83,smoothstep(.006,.112,relief));
      let stone=mix(reef,surface,bed);
      return mix(stone,vec3f(.65,.83,1.),smoothstep(13.,75.,length(p)));
    }`)
    const mat=new MeshBasicNodeMaterial({side:DoubleSide})
    const map=texture(color)
    mat.colorNode=stone({p:positionWorld,n:normalWorld,key:uniform(sun),st:uv(),boulder:map,smp:map}) as Node<'vec3'>
    const outcrops=[[-29,-3,.68,1.4],[28,1,.65,-1.36]]
    deposit(heights,positions)
    bed.needsUpdate=true
    const reef=new InstancedMesh(geometry,mat,outcrops.length)
    const transform=new Object3D()
    for(const [i,[x,z,s,a]] of outcrops.entries()){
      transform.position.set(x,-.42,z)
      transform.rotation.y=a
      transform.scale.set(s,1.16,s)
      transform.updateMatrix()
      reef.setMatrixAt(i,transform.matrix)
    }
    scene.add(reef)
    release=()=>{
      reef.removeFromParent()
      reef.dispose();mat.dispose();geometry.dispose()
      color.dispose();bitmap.close()
    }
  }
  const ready=load().catch(()=>{}) // The sand remains usable if the scan is unavailable.
  return {ready,bed:texture(bed),dispose(){controller.abort();release?.();bed.dispose()}}
}

/** Wet sand retains a glossy film after the bore retreats. Filter out the
 * small ripples and individual grains before they alias into the distance.
 */
const sand=(scan:boolean)=>wgslFn(`fn shadeBeach(p:vec3f,eye:vec3f,front:vec2f,bed:texture_2d<f32>,smp:sampler
  ${scan?',sandColor:texture_2d<f32>,sandBump:texture_2d<f32>,linear:sampler':''})->vec3f {
  let view=normalize(eye-p);
  let sun=normalize(vec3f(${sun.toArray().join(',')}));
  let scale=max(length(dpdx(p.xz)),length(dpdy(p.xz)));
  let q=p.xz+vec2f(0.2*sin(p.z*1.4),0.07*cos(p.x*2.1));
  let ridges=dot(q,vec2f(1.3,30.))+sin(q.x*2.2)+.53*cos(q.x*5.3+q.y)
    +1.83*sin(1.42*q.y+.63*q.x)+.47*sin(3.2*q.y+.36*q.x);
  let ripples=sin(ridges)*(1.-smoothstep(.02,.115,scale));
  let variation=cos(.74*q.x+q.y)*sin(1.9*q.y)+.34*sin(5.*q.x+4.*q.y);
  let b=fract(floor(p.xzx*296.)*vec3f(.1071,.1417,.1141));
  let hash=b+dot(b,b.zxy+33.13);
  let salt=fract((hash.x+hash.y)*hash.z)-.5;
  let grain=salt*(1.-smoothstep(.002,.043,scale));
  let z=p.z+.041*variation+.038*grain;
  let limit=1.-smoothstep(19.,26.,abs(p.x));
  let film=(1.-smoothstep(front.x-.05,front.x+.6,z))*limit;
  let trail=(1.-smoothstep(front.y-.35,front.y+.28,z))*limit;
  let damp=1.-smoothstep(8.1,10.6,z+.22*variation);
  let darkness=max(damp*.67,max(film,trail*.88));
  ${scan?`
  // Oblique projection and runoff channels follow the wet edge.
  let coord=vec2f(.33*p.x+.14*p.z,.33*p.z-.14*p.x)+.036*variation;
  let grains=textureSample(sandColor,linear,coord).rgb;
  let grit=textureSample(sandBump,linear,coord).rg*2.-1.;
  let detail=vec2f(.92*grit.x+.39*grit.y,.92*grit.y-.39*grit.x);
  let runoff=textureSample(sandBump,linear,p.xz*vec2f(.83,.115)+.05*variation).r-.5;
  let base=grains*vec3f(1.68,1.71,1.77)*mix(1.,.36,darkness);`:`
  let detail=vec2f(0.);
  let runoff=.18*variation;
  let base=mix(vec3f(1.13,.834,.462),vec3f(.39,.246,.138),darkness);`}
  let pooling=smoothstep(.52,.91,max(film,trail*.82)+.36*runoff+.05*variation);
  let rill=pooling*smoothstep(-.24,.21,runoff+.07*ripples);
  let band=dot(q,vec2f(6.52,7.2));
  let fine=variation*.052+ripples*(.021+.015*sin(band*.3))+grain*.29+.013*sin(band);
  let bump=detail*(.7-.62*rill);
  let normal=normalize(vec3f(.023*variation+.044*grain+bump.x,1.,-.16+.028*ripples+.05*grain-bump.y));
  let fresnel=.036+.88*pow(1.-saturate(dot(normal,view)),5.);
  let ray=reflect(-view,normal);
  let sky=mix(vec3f(.72,1.06,1.22),vec3f(.077,.41,.78),smoothstep(0.,.77,ray.y));
  let lobe=pow(max(dot(ray,sun),0.),195.);
  let sheen=pooling*(.24+.72*rill);
  let light=vec3f(.31,.37,.45)+vec3f(1.81,1.68,1.41)*saturate(dot(normal,sun));
  let dune=smoothstep(11.3,14.1,z+.51*variation+.32*runoff);
  let turf=vec3f(.037,.073,.026)*(.86+.37*variation);
  let color=mix(mix(base*(1.+fine)*light,sky,sheen*fresnel)+sheen*lobe*1.76,turf,dune);
  // The film only reflects an air interface above the waterline.
  // Underwater, use diffuse irradiance before transmission.
  let texel=1./vec2f(textureDimensions(bed));
  let st=.5+24.*texel*(p.xz+.052*vec2f(variation,ripples)+.02*grain);
  let h=textureSample(bed,smp,st).r;
  let dx=textureSample(bed,smp,st+vec2f(texel.x,0.)).r-h;
  let dz=textureSample(bed,smp,st+vec2f(0.,texel.y)).r-h;
  let diffuse=saturate(dot(sun,normalize(vec3f(-dx,.154,-dz))));
  let stone=vec3f(.048,.089,.077)+vec3f(.18,.152,.094)*diffuse;
  let bottom=mix(vec3f(.31,.25,.17),stone,smoothstep(.06,.57,h+.093*variation))*(1.+fine+.126*variation);
  let shore=mix(bottom,color,smoothstep(-.39,-.13,p.y));
  return mix(shore,vec3f(.57,.81,.95),smoothstep(38.,95.,length(p-eye)));
}`)

export function createBeach(scene:Scene,high=true){
  const horizon=islands(scene),rocks=reef(scene)
  const noise=new ImprovedNoise()
  const rise=(a:number,b:number,v:number)=>{
    const f=Math.max(0,Math.min(1,(v-a)/(b-a)))
    return f*f*(3-2*f)
  }
  // Share a single berm profile between plant roots and the sand.
  // Preserve the hydraulic slope out to the highest run-up.
  function bank(x:number,z:number){
    const inland=rise(10,16,z)
    const side=rise(26.2,32,Math.abs(x))*(1-.27*inland)
    const hill=inland===0?0:.46+.83*noise.noise(.16*x,.18*z,1)+.29*noise.noise(.52*x,.52*z,2)
    return .16*(z-6)-3*side+inland*hill-5*rise(18,20,z)
  }
  const roots:Plant[]=[]
  let seed=1243
  const random=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
  if(high)for(let i=0;i<672;i++){
    const x=54*random()-27
    const tree=i<103
    const z=(tree?13.68:11.84)+.51*Math.sin(.78*x)+(tree?3.3:2.45)*random()
    const h=tree?1.04+1.48*random():.47+.72*random()
    const kind=tree?(i%3?'pachira':'island'):'scrub'
    roots.push({kind,root:new Vector3(x,bank(x,z)-.2*h-.076,z),height:h,
      tint:new Color(.52+.42*random(),.72+.54*random(),.63),minLevel:tree?1:2,yaw:6.28*random(),width:1.36})
  }
  const plants=createPlants(scene,roots,{sun,high,key:breakLight.sun.color,
    fill:new Color(.35,.46,.43),haze:new Color(.33,.57,.72),clear:9,density:.0045})
  const n=600,rows=80
  const ground=new PlaneGeometry(64,40,n,rows).rotateX(-Math.PI/2)
  const vertices=ground.attributes.position
  for(let i=0;i<vertices.count;i++)vertices.setY(i,bank(vertices.getX(i),vertices.getZ(i)))
  const fronts=new BufferAttribute(new Float32Array(vertices.count*2),2).setUsage(DynamicDrawUsage)
  ground.setAttribute('waterline',fronts)
  const material=new MeshBasicNodeMaterial()
  const inputs={p:positionWorld,eye:cameraPosition,front:attribute('waterline','vec2'),bed:rocks.bed,smp:rocks.bed}
  material.colorNode=sand(false)(inputs) as Node<'vec3'>
  const grains=high?loadGrains(([color,bump])=>{
    const sandColor=texture(color)
    material.colorNode=sand(true)({...inputs,sandColor,sandBump:texture(bump),linear:sandColor}) as Node<'vec3'>
    material.needsUpdate=true
  }):undefined
  const beach=new Mesh(ground,material)
  beach.renderOrder=-1
  scene.add(beach)
  const columns=Array.from({length:n+1},(_,i)=>swashColumn(vertices.getX(i)))
  let last=NaN
  function update(t:number) {
    if(last===t)return
    last=t
    plants.update(t)
    // A short history sampled analytically keeps trail length independent of frame rate.
    for(let i=0;i<=n;i++){
      const x=vertices.getX(i)
      if(Math.abs(x)>26.2)continue
      const front=columns[i],line=front(t)
      const trail=Math.max(line,front(t-.54),front(t-1.08)-.22,front(t-1.62)-.6)
      fronts.setXY(i,line,trail)
    }
    // Each row has the same X coordinates. Copy the evaluated run-up in bulk.
    for(let row=1;row<=rows;row++)fronts.array.copyWithin(2*row*(n+1),0,2*(n+1))
    fronts.needsUpdate=true
  }
  update(0)
  function cameraFloor(x:number,z:number){
    return Math.max(1.05,Math.min(1.56,.16*(z-6)+.55),3-.6*Math.max(0,24-Math.abs(x)))
  }
  return {ready:Promise.all([rocks.ready,plants.ready,grains?.ready]).then(()=>{}),update,cameraFloor,dispose(){
    horizon();plants.dispose();rocks.dispose();grains?.dispose()
    beach.removeFromParent()
    ground.dispose()
    material.dispose()
  }}
}
