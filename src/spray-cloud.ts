import {
  Color, CustomBlending, HalfFloatType, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, OneFactor,
  PlaneGeometry, RenderTarget, Scene, Vector2, type Camera, type Node, type WebGPURenderer,
} from 'three/webgpu'
import {
  cameraFar, cameraNear, cameraProjectionMatrix, cameraViewMatrix, cameraWorldMatrix, float, instanceIndex, linearDepth,
  positionGeometry, screenSize, screenUV, texture, texture3D, varying, vec3, vec4, viewportDepthTexture, wgsl, wgslFn,
} from 'three/tsl'
import {bindLighting,type WaterLightingOptions} from './lighting.js'

// A flight sample contains centre, instantaneous velocity and (radius, optical
// thickness, packed horizontal wind). Evaluate the closed form from the birth on every draw.
// Drag acts on velocity relative to the air, including during descent.
export const flight=wgsl(`
fn spraySeed(i:u32)->vec4f{
  var a=i*vec4u(747796405u,2246822519u,1274126177u,3266489917u)+2891336453u;
  a=(a^(a>>vec4u(16u)))*2246822519u;
  return vec4f(a^(a>>vec4u(13u)))*(1./4294967296.);
}
fn sprayFlight(p:vec3f,v:vec3f,t:f32,k:f32,wind:vec3f,radius:f32,mass:f32)->mat3x3f{
  let terminal=wind-vec3f(0.,9.81/k,0.);
  let decay=exp(-k*t);
  let speed=mix(terminal,v,decay);
  let centre=p+v*t+(terminal-v)*(t-(1.-decay)/k);
  return mat3x3f(centre,speed,vec3f(radius,mass,bitcast<f32>(pack2x16float(wind.xz))));
}`)

// Project the shutter through the camera, including apparent expansion from
// motion toward the eye. Conserve integrated extinction as the kernel spreads.
const project=(fine:boolean,shutter?:number)=>wgslFn(`fn sprayFootprint(f:mat3x3f,q:vec2f,cam:mat4x4f,projection:mat4x4f,size:vec2f)->mat3x3f{
  let delta=f[0]-cam[3].xyz;
  let z=-dot(cam[2].xyz,delta);
  if(f[2].y<=0.||z<=.12){return mat3x3f();}
  let v=f[1]-delta*(dot(f[1],cam[2].xyz)*projection[2].w/z);
  let speed=vec2f(dot(v,cam[0].xyz),dot(v,cam[1].xyz));
  let pixel=2.*mix(1.,z,-projection[2].w)/(size.y*projection[1].y);
  let r=min(f[2].x,z*.09);
  ${shutter?`
  // Short exposures resolve individual beads. Limit the blur to the
  // projected travel during the exposure, including approach to the eye.
  let rate=length(speed);
  let axis=select(vec2f(0.,1.),speed/max(.0001,rate),rate>.0001);
  let radius=sqrt(r*r+.53*pixel*pixel);
  let trail=min(${shutter*.5}*rate,2.4*radius);
  let span=sqrt(radius*radius+trail*trail);
  let local=radius*q.x*vec2f(axis.y,-axis.x)+span*q.y*axis;
  `:fine?`
  // A small drop traces its camera-relative shutter path. A water parcel
  // also deforms along its air-relative velocity, even at the apex.
  let wind=unpack2x16float(bitcast<u32>(f[2].z));
  let air=vec3f(wind.x,0.,wind.y);
  let shear=v-air+delta*(dot(air,cam[2].xyz)*projection[2].w/z);
  let slip=vec2f(dot(shear,cam[0].xyz),dot(shear,cam[1].xyz));
  let clump=smoothstep(.009,.043,r);
  let direction=mix(speed,slip,clump);
  let axis=normalize(select(vec2f(0.,1.),direction,dot(direction,direction)>.00001));
  let veil=smoothstep(.07,.35,r);
  let strain=clump*smoothstep(.1,7.,length(slip));
  let radius=sqrt(r*r*(1.-.56*strain)+.53*pixel*pixel);
  // Half the length of the exposure, in metres on the view plane.
  let trail=.00833*dot(axis,speed);
  let lengthwise=r*(1.+mix(1.45,.56,veil)*strain+.16*clump);
  let span=sqrt(lengthwise*lengthwise+.53*pixel*pixel+trail*trail);
  let local=radius*q.x*vec2f(axis.y,-axis.x)+span*q.y*axis;
  `:`
  let axis=speed*inverseSqrt(.001+dot(speed,speed));
  let radius=sqrt(r*r+1.05*pixel*pixel);
  let trail=length(speed)*.009;
  let span=sqrt(radius*radius+trail*trail)+r*smoothstep(1.,9.,length(speed))*.75;
  let local=radius*q+(span-radius)*dot(q,axis)*axis;`}
  let point=f[0]+cam[0].xyz*local.x+cam[1].xyz*local.y;
  let tau=f[2].y*smoothstep(.12,.66,z)*r*r/(radius*span);
  return mat3x3f(point,vec3f(tau,z,speed.x),vec3f(speed.y,${shutter?'min(r/pixel,.69+110.*r)':'r/pixel'},0.));
}`)
const corner=wgslFn('fn sprayCorner(s:mat3x3f)->vec3f{return s[0];}')
const moments=wgslFn('fn sprayMoments(s:mat3x3f)->vec4f{return vec4f(s[1],s[2].x);}')
const radius=wgslFn('fn sprayRadius(s:mat3x3f)->f32{return s[2].y;}')
// A clump is a collection of smaller unresolved lobes. Give it internal
// structure in material space, filtered away on subpixel droplets.
const footprint=wgslFn(`fn sprayKernel(q:vec2f,a:vec4f,pixels:f32,seed:f32,
    noise:texture_3d<f32>,smp:sampler)->vec4f{
  let u=max(0.,1.-dot(q,q));
  if(u<=0.){return vec4f(0.);}
  let coord=vec3f(q*.24,0.)+fract(seed*vec3f(.618034,.31791,.70821));
  let tilt=textureSampleLevel(noise,smp,coord,0.);
  let detail=textureSampleLevel(noise,smp,coord*2.63+.12*tilt.gba,0.);
  let lobes=4.1*(tilt.r-.5)+2.9*(tilt.g-.5)+2.3*(detail.g-.5);
  let clump=mix(1.,min(6.,exp2(1.81*lobes-.64)),smoothstep(1.,4.,pixels));
  // The inverse second moment favours nearby water where foreground
  // spray overlaps a second plume behind a solid.
  return a.x*clump*u*u*vec4f(1.,16./(a.y*a.y),a.zw);
}`)

// Across the flow the film splits into several persistent strands. Along
// it the roots remain joined, then shear, perforate and taper to spray.
const strands=wgslFn(`fn sprayStrands(q:vec2f,a:vec4f,pixels:f32,seed:f32,
    noise:texture_3d<f32>,smp:sampler)->vec4f{
  let d=dot(q,q);
  if(d>=1.){return vec4f(0.);}
  let u=1.-d;
  let resolved=smoothstep(.97,3.6,pixels);
  var profile=u*u;
  if(resolved>0.){
    let origin=fract(seed*vec3f(.618034,.31791,.70821));
    let fold=textureSampleLevel(noise,smp,origin+vec3f(q*vec2f(.33,.29),0.),0.);
    let tip=.5+.5*q.y;
    let bend=(fold.a+fold.r-1.)*(.47+.94*tip);
    let x=q.x+bend;
    let grain=textureSampleLevel(noise,smp,origin+vec3f(x*.64,q.y*.32,fold.r*.27),0.);
    let ridge=3.2*(grain.r-.5)+2.2*(grain.g-.5)+1.8*(fold.g-.5);
    let ribbon=min(4.,exp2(1.55*ridge-.46));
    let width=.57+.38*tip;
    let arm=abs(x)-tip*tip*(.36+.25*fold.b);
    let threads=exp2(-6.*arm*arm/(width*width));
    let split=smoothstep(-.07,.41,grain.b-.49*tip);
    let fray=mix(.12,1.,split)*(.36+1.35*threads);
    profile=mix(profile,u*(1.03-.78*tip)*fray*ribbon,resolved);
  }
  return vec4f(a.x*profile,0.,0.,0.);
}`)

// Partition around the obstacle in view space. Each pair stores optical
// thickness and its first depth moment. The overlap is a partition of unity.
const partition=wgslFn(`fn sprayPartition(a:vec4f,z:f32,pivot:f32)->vec4f{
  let fraction=smoothstep(-.62,.62,z-pivot);
  let mass=a.x*vec2f(1.-fraction,fraction);
  return vec4f(mass.x,mass.x*z,mass.y,mass.y*z);
}`)

// Broad, low-opacity mist can cover thousands of pixels per particle.
// Keep the original droplet grid and place a smaller mist view to its
// right. Sum optical moments before lighting, including on shadow rays.
// Both views use the original pixel footprint and stable launch IDs.
const mistSources=new WeakSet<Mesh>()
const tile=wgslFn(`fn sprayTile(p:vec4f,size:vec2f,mist:bool)->vec4f{
  let width=floor(.75*size.x);
  let scale=vec2f(width/size.x,1.);
  let fine=p.xy*scale+vec2f(scale.x-1.,0.)*p.w;
  let height=ceil(size.y/3.);
  let origin=floor(.5*(size.y-height));
  let haze=p.xy*vec2f(1.-scale.x,height/size.y)+vec2f(scale.x,1.-(height+2.*origin)/size.y)*p.w;
  return vec4f(select(fine,haze,mist),p.zw);
}`)
const tap=(packed:boolean)=>wgsl(`fn sprayTap(field:texture_2d<f32>,smp:sampler,st:vec2f)->vec4f{
  ${packed?`let size=vec2f(textureDimensions(field));
  let width=floor(.75*size.x);
  let fine=vec2f(width,size.y);
  let haze=vec2f(size.x-width,ceil(size.y/3.));
  let a=clamp(st*fine,vec2f(.5),fine-.5);
  let b=clamp(st*haze,vec2f(.5),haze-.5)+vec2f(width,floor(.5*(size.y-haze.y)));
  return textureSampleLevel(field,smp,a/size,0.)+textureSampleLevel(field,smp,b/size,0.);`:
  'return textureSampleLevel(field,smp,st,0.);'}
}`)

const layeredLight=(packed:boolean)=>wgslFn(`fn sprayLayers(st:vec2f,field:texture_2d<f32>,smp:sampler,solid:f32,
  projection:mat4x4f,sun:vec3f,key:vec3f)->vec4f{
  let a=sprayTap(field,smp,st);
  if(a.x+a.z<.0003){return vec4f(0.);}
  let xy=(st-.5)*vec2f(2.,-2.)/vec2f(projection[0].x,projection[1].y);
  let ray=normalize(vec3f(xy,-1.));
  let dims=vec2f(textureDimensions(field));
  let texel=1./${packed?'vec2f(floor(.75*dims.x),dims.y)':'dims'};
  let dir=(sun.xy+xy*sun.z)*vec2f(1.,-1.);
  let stepUV=texel*dir*inverseSqrt(.045+dot(dir,dir));
  let optical=a.xz;
  let z=a.yw/max(vec2f(.00001),optical);
  let softness=clamp(z*.024,vec2f(.052),vec2f(1.2));
  let visible=smoothstep(-softness,softness*.6,solid-z);
  let left=sprayTap(field,smp,st+stepUV).xz;
  let right=sprayTap(field,smp,st-stepUV).xz;
  let side=vec2f(-stepUV.y,stepUV.x);
  let around=left+right+sprayTap(field,smp,st+side).xz+sprayTap(field,smp,st-side).xz;
  let peak=(optical-.25*around)/(optical+.054);
  let tau=optical*clamp(1.+1.11*peak,vec2f(.52),vec2f(1.71))*visible;
  var shadow=vec2f(0.);
  for(var i=0;i<4;i++){
    let d=sprayTap(field,smp,st+stepUV*(1.6*exp2(1.27*f32(i))));
    let dz=abs(z-d.yw/max(d.xz,vec2f(.00001)));
    shadow+=log(1.+d.xz)*exp(-dz/max(vec2f(.41),.11*z));
  }
  let facing=clamp((right-left)/(.53+right+left),vec2f(-1.),vec2f(1.));
  let forward=pow(saturate(dot(ray,sun)),5.);
  let trans=exp(-.41*shadow-.061*min(tau,vec2f(9.)));
  let glint=max(peak,vec2f(0.))*exp(-.94*tau);
  let light=(.099+1.31*trans)*(1.+.84*facing+.84*glint);
  let alpha=1.-exp(-tau);
  let weights=vec2f(alpha.x,alpha.y*(1.-alpha.x));
  let total=weights.x+weights.y;
  let value=dot(weights,light)/max(.00001,total);
  return vec4f(vec3f(.105,.168,.205)+key*(1.41+2.61*forward)*value,total);
}`,[tap(packed)])

export function sprayParticles(count:number,sample:Node<'mat3'>,volume:ReturnType<typeof texture3D>,split?:Node<'vec3'>,shutter?:number,mist?:Node<'bool'>){
  const plane=new PlaneGeometry(2,2)
  const geometry=new InstancedBufferGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position',plane.attributes.position)
  geometry.instanceCount=count
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,depthTest:false,
    blending:CustomBlending,blendSrc:OneFactor,blendDst:OneFactor,fog:false})
  const q=positionGeometry.xy
  const s=project(!!split,shutter)({f:sample,q,cam:cameraWorldMatrix,projection:cameraProjectionMatrix,size:screenSize})
  const point=corner(s) as Node<'vec3'>
  material.positionNode=point
  const data=varying(moments(s) as Node<'vec4'>)
  const kernel=(split?strands:footprint)(varying(q),data,
    varying(radius(s) as Node<'float'>),varying(float(instanceIndex)).setInterpolation('flat'),volume,volume) as Node<'vec4'>
  material.fragmentNode=split?partition(kernel,data.y,cameraViewMatrix.mul(vec4(split,1)).z.negate()) as Node<'vec4'>:kernel
  const mesh=new Mesh(geometry,material)
  if(mist){
    mistSources.add(mesh)
    const clip=cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(point,1)))
    material.vertexNode=tile(clip,screenSize,mist) as Node<'vec4'>
    // A quad crossing the edge of either viewport must not enter its neighbour.
    const right=screenUV.x.mul(screenSize.x).greaterThanEqual(screenSize.x.mul(.75).floor())
    const side=varying(float(mist)).setInterpolation('flat')
    material.fragmentNode=side.equal(float(right)).select(material.fragmentNode as Node<'vec4'>,vec4(0))
  }
  mesh.frustumCulled=false
  return mesh
}

// Use the upstream column as a short shadow ray. Suppress unrelated occluders
// at depth discontinuities. Velocity guides the last subpixel of shutter blur.
const illuminate=wgslFn(`fn sprayLight(st:vec2f,field:texture_2d<f32>,smp:sampler,solid:f32,
  projection:mat4x4f,sun:vec3f,key:vec3f)->vec4f{
  let a=textureSampleLevel(field,smp,st,0.);
  if(a.x<.0005){return vec4f(0.);}
  let z=4.*sqrt(a.x/max(.0000001,a.y));
  let texel=1./vec2f(textureDimensions(field));
  let flow=a.zw/a.x*vec2f(1.,-1.);
  let axis=flow*inverseSqrt(.3+dot(flow,flow));
  let offset=axis*.46*texel;
  let b=textureSampleLevel(field,smp,st+offset,0.);
  let c=textureSampleLevel(field,smp,st-offset,0.);
  // Across the shutter, thin drops focus light in a narrow ridge.
  // Detect isolated ridges in optical depth, before tone mapping.
  let side=vec2f(-axis.y,axis.x)*texel*1.25;
  let l=textureSampleLevel(field,smp,st+side,0.).x;
  let r=textureSampleLevel(field,smp,st-side,0.).x;
  let ridge=(a.x-.5*(l+r))/(a.x+.06);
  let tau=(.62*a.x+.19*(b.x+c.x))*(1.+clamp(.73*ridge,-.34,.52));
  let softness=clamp(z*.064,.035,2.7);
  let edge=smoothstep(-softness,softness*.6,solid-z);
  let xy=(st-.5)*vec2f(2.,-2.)/vec2f(projection[0].x,projection[1].y);
  let ray=normalize(vec3f(xy,-1.));
  let dir=(sun.xy+xy*sun.z)*vec2f(1.,-1.);
  let stepUV=1.72*texel*dir*inverseSqrt(.045+dot(dir,dir));
  var shadow=0.;
  for(var i=0;i<3;i++){
    let t=1.7*exp2(1.4*f32(i));
    let d=textureSampleLevel(field,smp,st+stepUV*t,0.);
    let dz=abs(z-4.*sqrt(d.x/max(.0000001,d.y)));
    shadow+=log(1.+d.x)*exp(-dz/max(.25,.084*z));
  }
  let forward=pow(saturate(dot(ray,sun)),5.);
  let trans=exp(-.36*shadow-.086*min(tau,9.));
  let fill=vec3f(.121,.209,.268);
  let scatter=key*(1.73+2.7*forward)*(.084+.916*trans);
  let flash=saturate(ridge)*exp(-1.37*tau);
  return vec4f(fill+scatter*(1.+1.43*flash),(1.-exp(-tau))*edge);
}`)

// Submit density before the main render pass opens. It only needs the final
// camera and the launch tables, so it can run ahead of planar reflections.
// Clouds on the same scene may be disposed in any order.
type Prepare=(renderer:WebGPURenderer,camera:Camera)=>void
const queues=new WeakMap<Scene,{before:Scene['onBeforeRender'];run:Scene['onBeforeRender'];jobs:Set<Prepare>}>()

function schedule(scene:Scene,prepare:Prepare){
  let queue=queues.get(scene)
  if(!queue){
    const before=scene.onBeforeRender,jobs=new Set<Prepare>()
    const run:Scene['onBeforeRender']=function(renderer,view,camera,...args){
      before.call(scene,renderer,view,camera,...args)
      for(const job of jobs)job(renderer as unknown as WebGPURenderer,camera)
    }
    queue={before,run,jobs}
    queues.set(scene,queue)
    scene.onBeforeRender=run
  }
  queue.jobs.add(prepare)
  return ()=>{
    queue.jobs.delete(prepare)
    if(queue.jobs.size)return
    if(scene.onBeforeRender===queue.run)scene.onBeforeRender=queue.before
    queues.delete(scene)
  }
}

/** A single transparent composite in the caller's scene. */
export function sprayCloud(scene:Scene,particles:ReturnType<typeof sprayParticles>,high:boolean,
    lighting:WaterLightingOptions|undefined,defaultSun:Node<'vec3'>,albedo?:Node<'vec3'>,layers=false){
  const field=new RenderTarget(1,1,{type:HalfFloatType,depthBuffer:false})
  const cloud=new Scene(),size=new Vector2(),clear=new Color()
  cloud.name='Spray density'
  cloud.add(particles)
  const image=texture(field.texture)
  // A reflector can have a different sample count than the main view.
  // Depth bindings and WGSL texture types must agree in both pipelines.
  const depth=viewportDepthTexture()
  const solid=linearDepth(depth).mul(cameraFar.sub(cameraNear)).add(cameraNear)
  const live=bindLighting(lighting)
  const sun=cameraViewMatrix.mul(vec4(live?.sun??defaultSun,0)).xyz
  const incident=live?.key?.rgb??vec3(.86,.93,1)
  const packed=mistSources.has(particles)
  const light=(layers?layeredLight(packed):illuminate)({st:screenUV,field:image,smp:image,solid,projection:cameraProjectionMatrix,
    sun,key:albedo?incident.mul(albedo):incident}) as Node<'vec4'>
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,depthTest:false,fog:false})
  let samples=0
  const key=material.customProgramCacheKey.bind(material)
  material.customProgramCacheKey=()=>key()+'-samples-'+samples
  material.name='Spray scattering'
  const quad=vec4(positionGeometry.xy,0,1),hidden=vec4(0,0,0,1)
  material.vertexNode=quad
  material.colorNode=light.rgb
  material.opacityNode=light.a
  const mesh=new Mesh(new PlaneGeometry(2,2),material)
  mesh.name='Spray scattering'
  mesh.renderOrder=6
  // A perspective mirror's near and far planes are no longer parallel.
  // Cull during projection, before touching the main view's depth bindings.
  mesh.intersectsFrustum=f=>!('planes' in f)||!(f.planes[4].normal.dot(f.planes[5].normal)>-.99999)
  let prepared:Camera|undefined
  const cancel=schedule(scene,(renderer,camera)=>{
    const p=camera.projectionMatrix.elements
    if(!mesh.visible||mesh.parent!==scene||!mesh.layers.test(camera.layers)||p[2]!==0||p[6]!==0)return
    draw(renderer,camera)
    prepared=camera
  })
  mesh.onBeforeRender=(r,_scene,camera)=>{
    const renderer=r as unknown as WebGPURenderer
    // Oblique reflection cameras clip the scene against the water. Their
    // depth cannot be linearised from near and far, so omit this overlay.
    const p=camera.projectionMatrix.elements
    const skip=p[2]!==0||p[6]!==0
    const count=skip?-1:renderer.currentSamples
    if(samples!==count){
      samples=count
      material.vertexNode=skip?hidden:quad
      material.colorNode=skip?hidden.rgb:light.rgb
      material.opacityNode=skip?hidden.x:light.a
      material.needsUpdate=true
    }
    if(skip)return
    // Fall back to the draw site if the application replaced the scene
    // hook, reparented the mesh or rendered another view in between.
    if(prepared!==camera)draw(renderer,camera)
    prepared=undefined
  }
  function draw(renderer:WebGPURenderer,camera:Camera){
    const target=renderer.getRenderTarget(),auto=renderer.autoClear,alpha=renderer.getClearAlpha()
    const color=renderer.autoClearColor
    const face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel(),mrt=renderer.getMRT()
    renderer.getClearColor(clear)
    if(target)size.set(target.width,target.height)
    else renderer.getDrawingBufferSize(size)
    const scale=high?.75:.5
    const width=Math.ceil(size.x*scale)
    field.setSize(packed?width+Math.ceil(width/3):width,Math.ceil(size.y*scale))
    try{
      renderer.autoClear=renderer.autoClearColor=true
      renderer.setClearColor(0,0)
      renderer.setMRT(null)
      renderer.setRenderTarget(field)
      renderer.render(cloud,camera)
    }finally{
      renderer.setRenderTarget(target,face,level)
      renderer.setMRT(mrt)
      renderer.autoClear=auto
      renderer.autoClearColor=color
      renderer.setClearColor(clear,alpha)
    }
  }
  scene.add(mesh)
  return {
    mesh,
    dispose(){
      cancel()
      for(const item of [mesh,particles]){
        item.removeFromParent()
        item.geometry.dispose()
        item.material.dispose()
      }
      depth.dispose()
      field.dispose()
    },
  }
}
