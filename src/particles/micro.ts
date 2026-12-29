import {
  CustomBlending, HalfFloatType, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial,
  OneFactor, PlaneGeometry, RenderTarget, RGFormat, Scene, type Node, type StorageBufferAttribute, type Texture,
} from 'three/webgpu'
import {
  cameraProjectionMatrix, cameraViewMatrix, float, instanceIndex, positionGeometry, screenUV,
  storage, texture, uint, varying, vec2, vec3, vec4, wgsl, wgslFn,
} from 'three/tsl'

// A drop or rising bubble for tank spray, three layers for diffuse foam.
// Their centres and stretch axes are fixed to particle IDs in world space.
// There is no screen-space or time-driven noise input.
const clusterRadius=.67
const place=(beads:boolean,glass:boolean,dense:boolean)=>wgslFn(`fn microPlace(
  centre:vec4f,air:f32,id:u32,q:vec2f,view:mat4x4f,spacing:f32,clip:vec4f,t:f32
)->vec4f{
  ${dense?'':'let layer=f32(id%3u);'}
  if(${dense?'centre.w>=.63&&air<=.105':glass&&beads?'air<=0.':beads?'air<=.16+.14*layer':'air<=.025+.075*layer'}){return vec4f(0.,0.,1.,0.);}
  var h=vec4u(id/${dense?'1':'3'}u)*vec4u(747796405u,2246822519u,1274126177u,3266489917u)+2891336453u;
  h=(h^(h>>vec4u(16u)))*2246822519u;
  let r=vec4f(h^(h>>vec4u(13u)))*(1./4294967296.);
  let axis=normalize(vec3f(2.*r.x-1.,2.*r.y-.52,2.*r.z-1.)+vec3f(.001));
  ${dense?`if(centre.w>.63){
    // Resolve the near side of a plume as individual buoyant beads.
    let amount=smoothstep(.105,.59,air)*smoothstep(.62,.78,centre.w);
    if(amount<=0.){return vec4f(0.,0.,1.,0.);}
    let age=fract(t*(.6+.48*r.x)+r.y);
    let p=view*vec4f(centre.xyz+spacing*(axis*.49+vec3f(0.,1.4*age-.56,0.)),1.);
    if(-p.z<=clip.x || -p.z>=clip.y){return vec4f(0.,0.,1.,0.);}
    let fade=smoothstep(0.,.18,age)*(1.-smoothstep(.69,1.,age));
    return vec4f(p.xy+q*spacing*.49,p.z,amount*fade);
  }
  // Only sparsely supported parcels shed a drop. Keep its centre
  // locked to the particle throughout the exposure.
  let loose=1.-smoothstep(.435,.63,centre.w);
  let strength=loose*(.53+.47*smoothstep(.02,.28,air));
  if(strength<=0.){return vec4f(0.,0.,1.,0.);}
  let p=view*vec4f(centre.xyz,1.);
  if(-p.z<=clip.x || -p.z>=clip.y){return vec4f(0.,0.,1.,0.);}
  return vec4f(p.xy+q*${clusterRadius}*spacing,p.z,-strength);`:glass&&beads?`// A stretching neck breaks into a thread and satellite drops.
  // Keep the thread in the same projected direction as its endpoints.
  let torn=1.-smoothstep(.49,.77,centre.w);
  if(layer==0. || centre.w<.65){
    let axis2=(view*vec4f(axis,0.)).xy;
    let along=normalize(axis2+vec2f(.0001));
    let side=vec2f(-along.y,along.x);
    let span=(.46+.72*r.y)*spacing;
    let p=view*vec4f(centre.xyz+axis*span*(layer-.65),1.);
    if(-p.z<=clip.x || -p.z>=clip.y){return vec4f(0.,0.,1.,0.);}
    let radius=spacing*(.041+.086*r.w*r.w);
    let neck=4.*torn*(1.-torn);
    let lengthwise=radius+span*length(axis2)*(.13+.91*neck);
    let extent=(along*q.y*lengthwise+side*q.x*radius)/(1.+layer*.65);
    let opacity=smoothstep(.02,.33,air)*select(torn+.075,smoothstep(.43,.9,torn),layer>.5);
    return vec4f(p.xy+extent,p.z,-max(.00001,opacity));
  }`:beads?`// Resolve detached parcels as a primary bead and two smaller
  // satellites. A cloud-sized splat would blur the whole silhouette.
  if(centre.w<.54){
    let p=view*vec4f(centre.xyz+axis*layer*.61*spacing,1.);
    if(-p.z<=clip.x || -p.z>=clip.y){return vec4f(0.,0.,1.,0.);}
    let radius=spacing*(.057+.121*r.z)/(1.+layer);
    let dir=(view*vec4f(axis,0.)).xy;
    let extent=(q+.49*dir*dot(dir,q))*radius;
    return vec4f(p.xy+extent,p.z,-air*(1.-smoothstep(.38,.54,centre.w)));
  }`:''}
  ${glass&&!dense?`// Entrained gas drifts up relative to its carrier. Phase and buoyant
  // speed are parcel-local, with zero opacity at both ends of the rise.
  if(layer>.5){
    let age=fract(t*(.61+.64*r.y)+r.x+.44*layer);
    let offset=axis*(.38+.25*layer)+vec3f(0.,2.16*age-.83,0.);
    let p=view*vec4f(centre.xyz+spacing*offset,1.);
    if(-p.z<=clip.x || -p.z>=clip.y){return vec4f(0.,0.,1.,0.);}
    let radius=spacing*(.036+.116*r.w*r.w)*mix(1.,.59,layer-1.);
    let fade=smoothstep(0.,.16,age)*(1.-smoothstep(.73,1.,age));
    let amount=fade*${beads?'smoothstep(.65,.81,centre.w)':'smoothstep(.54,.76,centre.w)'}*smoothstep(.16+.14*layer,.88,air);
    return vec4f(p.xy+q*radius,p.z,2.+amount);
  }`:''}
  ${dense?'':`let loft=1.-smoothstep(.47,.98,centre.w);
  let lift=(.16+layer*(.27+.55*r.w+.22*loft))*spacing;
  let pos=view*vec4f(centre.xyz+axis*lift,1.);
  if(-pos.z<=clip.x || -pos.z>=clip.y){return vec4f(0.,0.,1.,0.);}
  let direction=(view*vec4f(axis,0.)).xy;
  let radius=spacing*${beads?'.52*':''}(.51+.65*r.z)*select(.82,select(.43,.21,layer>1.5),layer>.5)*
    mix(.42,1.,smoothstep(.42,.77,centre.w));
  let delta=(q+direction*dot(direction,q)*(.76+.51*layer))*radius;
  let amount=${glass?'smoothstep(.54,.83,centre.w)*smoothstep(.16,.87,air)':'smoothstep(.025+.075*layer,.87,air)'}*(.56+.82*r.y);
  return vec4f(pos.xy+delta,pos.z,amount);`}
}`)

const grainNoise=wgsl(`
fn foamGrain(x:vec2f)->f32{
  let u=fract(x);
  let v=u*u*(3.-2.*u);
  let p=floor(x);
  let h=fract(dot(p,vec2f(.1213,.1739))+vec4f(0.,.1213,.1739,.2952));
  let k=fract(94.33*h*(h+28.24));
  return mix(mix(k.x,k.y,v.x),mix(k.z,k.w,v.x),v.y);
}
`)
const grains=(tank:boolean)=>wgslFn(`fn microGrains(
  info:vec4f,st:vec2f,seed:f32,streak:vec2f,spacing:f32,surface:texture_2d<f32>,solid:texture_depth_2d,clip:vec4f
)->vec4f{
  let q=info.xy;
  let pixel=max(.0001,max(length(dpdx(q)),length(dpdy(q))));
  let dist=dot(q,q);
  if(dist>1.){discard;}
  let p=vec2i(st*vec2f(textureDimensions(surface)));
  let z=textureLoad(surface,p,0).x;
  let obstacle=clip.w/(textureLoad(solid,vec2i(st*vec2f(textureDimensions(solid))),0)+clip.z);
  let depth=-info.z;
  if(depth>=obstacle){discard;}
  let inside=select(0.,max(0.,depth-z)/spacing,z>0.);
  if(inside>3.5){discard;}
  let column=exp(-.98*inside);
  ${tank?`{
    if(info.w>0.){
      if(z<=0. || depth<z-.12*spacing){discard;}
      // Sub-spacing bubbles stay in the parcel frame as it rises.
      // Convolve their discs before they shrink below one pixel.
      let axis=normalize(fract(round(seed)*vec2f(.56984,.75488))-.499);
      let cell=vec2f(dot(axis,q),dot(axis,vec2f(-q.y,q.x)))*1.72;
      let id=floor(cell);
      let h=fract(dot(id,vec2f(.137,.713))+.3721*round(seed)+vec3f(.117,.279,.716));
      let u=fract((h+17.13)*h*43.17);
      let d=fract(cell)-.5-.58*(u.xy-.5);
      let rad=.075+.165*u.z*u.z;
      let width=rad*rad+1.3*pixel*pixel;
      let r2=dot(d,d)/width;
      let beads=exp(-1.52*r2)*rad*rad/width;
      let body=info.w*column*(1.-smoothstep(.31,1.,dist))*beads;
      return vec4f(body*1.72,body*.43,0.,1.);
    }
    // Integrate a lit bead over a 1/180 s shutter. Filter the rim
    // and highlight with the same moving footprint as the body.
    let radius=.17+.16*fract(round(seed)*.75488);
    let variance=radius*radius+.44*pixel*pixel;
    let blur=streak*min(1.,.71/max(.001,length(streak)));
    let swept=variance+dot(blur,blur)/3.;
    let x=dot(q,blur);
    let r2=(dist-x*x/(3.*swept))/variance;
    let kernel=(-info.w)*column*radius*radius*inverseSqrt(variance*swept);
    let body=kernel*(1.-smoothstep(.31,1.45,r2));
    let key=q+radius*vec2f(.28,.41);
    let light=exp(-8.*dot(key,key)/swept);
    return vec4f(body*(.28+.55*r2),body*(.08+1.6*light),0.,1.);
  }`:`if(info.w>=2.){
    if(z<=0. || depth<=z){discard;}
    let amount=(info.w-2.)*exp(-.52*inside)*smoothstep(0.,.45,inside);
    let rim=smoothstep(.28,.79,dist)*(1.-smoothstep(.81,1.,dist));
    let spec=exp(-13.*dot(q+vec2f(.24,.46),q+vec2f(.24,.46)));
    return vec4f(amount*(.23+.82*rim),amount*(.17*rim+1.83*spec),0.,1.);
  }
  if(info.w<0.){
    let rim=smoothstep(.27,1.,dist);
    let spec=exp(-26.*dot(q+vec2f(.27,.43),q+vec2f(.27,.43)));
    let shine=(-info.w)*column*(.23+rim+4.*spec);
    return vec4f(shine,shine,0.,1.);
  }
  // Each parcel has a distinct irregular plume. Rotate and warp the
  // finer breakup layer to avoid grids of identical thin-film rings.
  let offset=fract(vec2f(.7353,.3197)*seed)*48.;
  let axis=normalize(fract(offset)*2.-1.+vec2f(.003));
  let uv=vec2f(dot(axis,q),dot(vec2f(-axis.y,axis.x),q));
  let scale=1.19+1.42*fract(.749*seed);
  let body=foamGrain(uv*scale+offset);
  let filament=foamGrain(uv*vec2f(2.6,5.3)+offset.yx+.67*body);
  let spray=foamGrain((q+vec2f(filament,body)*.084)*9.8+offset);
  let coarse=mix(body,.5,smoothstep(.37,1.5,pixel*scale));
  let mid=mix(filament,.5,smoothstep(.56,1.65,pixel*4.7));
  let resolved=1.-smoothstep(.68,2.,pixel*9.8);
  let grain=.47*coarse+.35*mid+.18*mix(.5,spray,resolved);
  let envelope=(1.-smoothstep(.02,1.,dist))*info.w*column;
  let lift=smoothstep(.31,.73,grain);
  let fog=envelope*(.055+.58*lift*lift);
  let sparkle=envelope*resolved*column*smoothstep(.74,.96,spray)*lift;
  return vec4f(fog,sparkle,0.,1.);`}
}`,tank?[]:[grainNoise])

export function createMicrobubbles(positions:StorageBufferAttribute,air:StorageBufferAttribute,
    spacing:number,front:Texture,solid:ReturnType<typeof texture>,clip:Node<'vec4'>,beads=false,time?:Node<'float'>,
    velocities?:StorageBufferAttribute,dense=false){
  const plane=new PlaneGeometry(2,2)
  const geometry=new InstancedBufferGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position',plane.attributes.position)
  const layers=dense?1:3
  geometry.instanceCount=positions.count*layers
  const material=new MeshBasicNodeMaterial({depthTest:false,depthWrite:false,transparent:true})
  material.blending=CustomBlending
  material.blendSrc=OneFactor
  material.blendDst=OneFactor
  const i=instanceIndex.div(uint(layers))
  const q=positionGeometry.xy
  const centre=storage(positions,'vec4').toReadOnly().element(i)
  const fraction=storage(air,'float').toReadOnly().element(i)
  const velocity=dense&&velocities?storage(velocities,'vec4').toReadOnly().element(i).xyz:vec3(0)
  const src=place(beads,!!time,dense)({t:time??float(0),centre,air:fraction,id:instanceIndex,q,
    view:cameraViewMatrix,spacing,clip}) as Node<'vec4'>
  // Project the shutter displacement into the droplet footprint.
  const v=cameraViewMatrix.mul(vec4(velocity,0))
  const c=cameraViewMatrix.mul(vec4(centre.xyz,1))
  const shutter=1/(clusterRadius*180*spacing)
  const streak=dense&&velocities?varying(v.xy.sub(c.xy.mul(v.z.div(c.z.min(-.001)))).mul(shutter)):vec2(0)
  material.vertexNode=cameraProjectionMatrix.mul(vec4(src.xyz,1))
  const seed=varying(instanceIndex.mod(uint(997)).toFloat())
  const info=varying(vec4(q,src.zw))
  material.fragmentNode=grains(dense)({info,streak,st:screenUV,seed,spacing,surface:texture(front),solid,clip}) as Node<'vec4'>
  const target=new RenderTarget(1,1,{depthBuffer:false,type:HalfFloatType,format:RGFormat})
  const scene=new Scene()
  const mesh=new Mesh(geometry,material)
  mesh.frustumCulled=false
  mesh.layers.enableAll()
  scene.add(mesh)
  return {scene,target,dispose(){geometry.dispose();material.dispose()}}
}
