import {detail as loadDetail} from './preload'
import { CanvasTexture, NoBlending, RepeatWrapping, SRGBColorSpace, type Node } from 'three/webgpu'
import { cameraPosition, cameraProjectionMatrix, cameraViewMatrix, float, positionGeometry,
  positionWorld, texture, varying, vec4, wgsl, wgslFn } from 'three/tsl'
import { createTransmission } from '../src/transmission'
import type { createBluewater } from '../src'

// The planar mirror handles long paths. Close to a rolling hull it can miss
// by the entire wave height. Search the opaque viewport along a short ray
// reflected about the same normal used to refract the underwater half.
const trace=wgsl(`fn cargoHit(start:vec4f,step:vec4f,proj:mat4x4f,
    depth:texture_depth_multisampled_2d)->vec4f{
  let size=vec2f(textureDimensions(depth));
  var best=vec4f(0.);
  var dist=.009;
  var previous=vec2f(0.);
  for(var j=0;j<16;j++){
    let point=start+dist*step;
    let uv=.5+vec2f(.5,-.5)*point.xy/point.w;
    if(any(uv<=vec2f(0.))||any(uv>=vec2f(1.))){break;}
    let pixel=vec2i(uv*size);
    // Most samples land in open water. Clear depth cannot be a
    // bracket endpoint, so skip both reconstruction and confidence.
    let sampleDepth=textureLoad(depth,pixel,0);
    if(sampleDepth>=1.){
      previous=vec2f(0.);
      dist=dist*1.29+.006;
      continue;
    }
    let z=proj[3].z/(sampleDepth+proj[2].z);
    let gap=point.w-z;
    // Interpolate a bracketed hit to avoid quantised bands across a
    // submerged face. Reject crossings over background depth jumps.
    if(previous.y<0.&&gap>=0.&&gap-previous.y<.055+.68*dist){
      let t=mix(previous.x,dist,-previous.y/(gap-previous.y));
      let hit=start+t*step;
      best=vec4f(.5+vec2f(.5,-.5)*hit.xy/hit.w,t,1.-smoothstep(.57,1.27,t));
      break;
    }
    previous=vec2f(dist,gap);
    let error=abs(gap);
    let confidence=(1.-smoothstep(.005+.07*dist,.015+.20*dist,error))*(1.-smoothstep(.57,1.27,dist));
    if(confidence>best.w){best=vec4f(uv,dist,confidence);}
    if(best.w>.99&&gap>=0.){break;}
    dist=dist*1.29+.006;
  }
  let margin=min(best.xy,1.-best.xy);
  best.w*=smoothstep(.0,.023,min(margin.x,margin.y));
  return best;
}`)

const optics=wgslFn(`fn cargoOptics(p:vec3f,eye:vec3f,s:vec2f,sea:vec3f,under:vec4f,valid:f32,
    view:mat4x4f,proj:mat4x4f,depth:texture_depth_multisampled_2d,color:texture_2d<f32>,mirror:f32)->vec3f{
  let v=normalize(eye-p);
  let n=normalize(vec3f(s.x,1.,s.y));
  let fresnel=.021+.979*pow(1.-saturate(dot(n,v)),5.);
  let visibility=1.-smoothstep(16.,29.,distance(eye,p));
  if(visibility<=0.){return sea;}
  let vp=proj*view;
  let origin=vp*vec4f(p,1.);
  let size=vec2f(textureDimensions(color));
  // The transmission plane works well on decks. At a silhouette, look
  // for an actual depth intersection along the bent ray instead.
  let bent=refract(-v,n,1./1.333);
  let below=cargoHit(origin,vp*vec4f(bent,0.),proj,depth);
  let pigment=mix(textureLoad(color,vec2i(below.xy*size),0).rgb,under.rgb,.36*valid);
  let travel=mix(below.z,under.w,.36*valid);
  // Coastal attenuation per metre. Confidence already fades long paths.
  let filterLight=exp(-vec3f(.65,.4,.47)*travel);
  let weight=(1.-fresnel)*.59*below.w*visibility;
  var result=mix(sea,pigment,weight*filterLight);
  let ray=reflect(-v,n);
  if(mirror==0.||ray.y<=.01){return result;}
  let above=cargoHit(origin,vp*vec4f(ray,0.),proj,depth);
  let reflected=textureLoad(color,vec2i(above.xy*size),0).rgb;
  return mix(result,reflected,above.w*(.15+.68*fresnel)*smoothstep(.01,.16,ray.y)*visibility);
}`,[trace])

// Bake eelgrass once in bed space. Roots cluster on the margins of
// sand patches, with blades bent by the same slowly varying current.
function meadow(){
  const tile=document.createElement('canvas')
  const size=tile.width=tile.height=1024
  const ctx=tile.getContext('2d')!
  ctx.fillStyle='#94885b'
  ctx.fillRect(0,0,size,size)
  let state=5537
  const random=()=> (state=Math.imul(1664525,state)+1013904223>>>0)/4294967296
  // Duplicate border clumps with identical random blades across the seam.
  const offsets=(x:number)=>x<80?[0,size]:x>size-80?[0,-size]:[0]
  const roots=[]
  for(let i=0;i<63;i++){
    const x=random()*size,y=random()*size,r=40+random()*107
    for(let j=0;j<r*.6;j++){
      const a=random()*Math.PI*2,d=r*Math.sqrt(random())
      const u=(size+x+Math.cos(a)*d)%size,v=(size+y+Math.sin(a)*d*.67)%size
      const angle=.85*Math.sin(4*Math.PI*u/size)+.7*Math.sin(6*Math.PI*v/size)
      for(const dx of offsets(u))for(const dy of offsets(v))roots.push({u:u+dx,v:v+dy,angle,seed:state})
    }
  }
  ctx.fillStyle='#23341acc'
  for(const {u,v} of roots){
    ctx.beginPath()
    ctx.ellipse(u,v,15,10,0,0,Math.PI*2)
    ctx.fill()
  }
  const palette=['#162010','#2a3b16','#425220','#8e9632','#6a7929']
  for(const {u,v,angle,seed} of roots){
    state=seed
    for(let i=0;i<9;i++){
      const a=angle+2.9*(random()-.5),l=14+random()*48,bend=(random()-.5)*l
      const x=l*Math.cos(a),y=l*Math.sin(a)
      ctx.strokeStyle=palette[Math.floor(random()*palette.length)]
      ctx.lineWidth=1+random()*2
      ctx.beginPath()
      ctx.moveTo(u,v)
      ctx.quadraticCurveTo(u+x*.4-bend*Math.sin(a),v+y*.4+bend*Math.cos(a),u+x,v+y)
      ctx.stroke()
    }
  }
  // The hull trace and contact lookup already consume the other
  // fifteen sampled textures in the WebGPU baseline profile.
  const grass=new CanvasTexture(tile)
  const sand=new Image()
  let disposed=false
  void loadDetail(async()=>{
    sand.src=new URL('./assets/cargo-sand.webp',import.meta.url).href
    await sand.decode()
  }).then(()=>{
    if(disposed)return
    ctx.globalCompositeOperation='soft-light'
    ctx.drawImage(sand,0,0,size,size)
    grass.needsUpdate=true
  },()=>{})
  grass.wrapS=grass.wrapT=RepeatWrapping
  grass.colorSpace=SRGBColorSpace
  return {grass,dispose(){disposed=true;grass.dispose()}}
}

// The short hull trace cannot see a bed several metres down. Intersect
// the same refracted ray with the plane at the spectral depth, including
// the foreground where the bottom projects outside the viewport.
const floorUV=wgslFn(`fn floorUV(p:vec3f,eye:vec3f,s:vec2f,depth:f32)->vec4f{
  let v=normalize(eye-p);
  let n=normalize(vec3f(s.x,1.,s.y));
  let bent=refract(-v,n,1./1.333);
  let travel=(depth+p.y)/max(.2,-bent.y);
  let weight=smoothstep(.12,.63,v.y)*smoothstep(.0,.57,dot(n,v));
  return vec4f((p.xz+travel*bent.xz)/12.,travel,weight);
}`)
const sandLight=wgslFn(`fn sandLight(sea:vec3f,sand:vec3f,hit:vec4f)->vec3f{
  let column=exp(-vec3f(.31,.241,.31)*hit.z);
  return sea+hit.w*column*sand*.71;
}`)

// Integrate sunlit scatter over the first few metres of the refracted
// column. Trace each station back to the moving wave slopes in the
// direction of the transmitted sunlight.
const column=wgslFn(`fn cargoColumn(sea:vec3f,p:vec3f,eye:vec3f,addressUV:vec2f,s:vec2f,
    slope:texture_2d<f32>,smp:sampler,period:f32,sun:vec3f)->vec3f{
  let v=normalize(eye-p);
  let n=normalize(vec3f(s.x,1.,s.y));
  let ray=refract(-v,n,1./1.333);
  let light=refract(-normalize(sun),vec3f(0.,1.,0.),1./1.333);
  let step=(ray.xz-ray.y*light.xz/light.y)*.52;
  var energy=0.;
  for(var i=0;i<6;i++){
    let uv=(addressUV+(f32(i)+.5)*step)/period;
    let tilt=textureSampleLevel(slope,smp,uv,.85).xy;
    energy+=smoothstep(-.11,.21,dot(tilt,sun.xz))*exp(-.36*f32(i));
  }
  let entry=saturate(dot(n,v));
  return sea+vec3f(.014,.039,.045)*energy*entry*(1.-smoothstep(8.,23.,distance(eye,p)));
}`)

export function cargoOptics(sea:ReturnType<typeof createBluewater>,reflections:boolean,depth?:number){
  const {material}=sea.mesh
  // Preserve the wave bands' material coordinates across horizontal chop.
  const patch=positionGeometry.xz.add(cameraPosition.xz.mul(8).floor().div(8))
  const coords=varying(patch)
  const [a,b,c]=sea.waves.bands.map(({slope,length,size})=>
    texture(slope,coords.div(length).add(.5/size)).level(float(0)).xy)
  const slope=a.add(b).add(c.mul(.62))
  const bed=depth?meadow():undefined
  if(depth&&bed){
    // The wider bed footprint averages the steepest short ripples.
    const bedSlope=a.add(b.mul(.39)).add(c.mul(.04))
    const hit=floorUV(positionWorld,cameraPosition,bedSlope,float(depth)) as Node<'vec4'>
    material.colorNode=sandLight(material.colorNode!,texture(bed.grass,hit.xy).rgb,hit) as Node<'vec3'>
  }else{
    const band=sea.waves.bands[1],map=texture(band.slope)
    material.colorNode=column({sea:material.colorNode!,p:positionWorld,eye:cameraPosition,addressUV:coords,
      s:slope,slope:map,smp:map,period:band.length,sun:sea.sky.sun}) as Node<'vec3'>
  }
  const through=createTransmission(vec4(0,slope.negate(),0))
  material.transparent=true
  material.blending=NoBlending
  material.forceSinglePass=true
  sea.mesh.renderOrder=-1000
  material.colorNode=optics(positionWorld,cameraPosition,slope,material.colorNode!,through.sample,through.confidence,
    cameraViewMatrix,cameraProjectionMatrix,through.depth,through.bottom,float(Number(reflections))) as Node<'vec3'>
  return {dispose(){through.dispose();bed?.dispose()}}
}
