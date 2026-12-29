import { type Camera,
  DoubleSide, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry, StorageBufferAttribute,
  type Node, type Scene, type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, cameraPosition, cameraWorldMatrix, float, instanceIndex, positionGeometry, positionWorld,
  storage, texture3D, uint, uniform, uv, varying, vec3, wgsl, wgslFn,
} from 'three/tsl'
import {bindLighting,lightSpray,type WaterLightingOptions} from './lighting.js'
import { noiseVolume } from './noise-volume.js'
import { riverLayout, type RiverLayout, type RiverSource } from './river-layout.js'

/** Extract the foot of steep steps once from RiverField's immutable CPU
 * bathymetry. Each record points to the wall toe and a feeder 1.2 m back.
 * Smooth the horizontal normal over five cells, avoiding grid-aligned jets. */
function sitesFor(state:StorageBufferAttribute,w:number,h:number,dx:number){
  const bed=state.array
  const step=Math.max(.72,2.4*dx)
  // Deterministic reservoir sampling bounds both scratch space and draw
  // work even on rough 2048² beds. Keep every site for short walls.
  const limit=1024
  const sites=new Float32Array(limit*4)
  let seen=0,seed=84157
  const at=(x:number,z:number)=>Math.min(w-1,Math.max(0,x))+w*Math.min(h-1,Math.max(0,z))
  const count=(i:number)=>bed[4*i+3]
  for(let i=0;i<w*h;i++){
    const x=i%w,z=Math.floor(i/w),base=count(i)
    if(Math.max(count(at(x-1,z)),count(at(x+1,z)),count(at(x,z-1)),count(at(x,z+1)))<base+step)continue
    let nx=0,nz=0
    for(let u=-2;u<=2;u++)for(let v=-2;v<=2;v++){
      const depth=count(at(x+u,z+v))-base
      const k=Math.max(0,Math.min(1,depth/step))/(1+u*u+v*v)
      nx+=u*k;nz+=v*k
    }
    const len=Math.hypot(nx,nz)
    if(len<.1)continue
    nx/=len;nz/=len
    let j=seen++
    if(j>=limit){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      j=Math.floor((seed/4294967296)*seen)
      if(j>=limit)continue
    }
    const reach=Math.max(1,1.2/dx)
    sites[4*j]=i
    sites[4*j+1]=at(Math.round(x-reach*nx),Math.round(z-reach*nz))
    sites[4*j+2]=nx
    sites[4*j+3]=nz
  }
  const n=Math.min(limit,seen)
  return {n,buffer:new StorageBufferAttribute(sites.slice(0,4*Math.max(1,n)),4)}
}

const launch=wgslFn(`fn impactEvent(old:vec4f,c:vec4f,feed:vec4f,foam:vec4f,
    wall:vec4f,t:f32,reset:f32,skip:f32,storm:f32)->vec4f{
  let age=t-old.x;
  let axis=wall.zw;
  let stage=c.w+c.x;
  let incoming=dot(feed.yz,axis)/max(.06,feed.x);
  let toe=dot(c.yz,axis)/max(.06,c.x);
  // At the top of the run-up the reflected flow already opposes the
  // incoming crest. Include its hydraulic head if there is entrained air.
  let head=max(0.,stage-feed.x-feed.w);
  let turbulence=saturate(foam.w+.36*foam.x);
  let load=max(max(toe,incoming),sqrt(19.62*head)*turbulence);
  let wet=smoothstep(.055,.33,c.x)*smoothstep(.05,.52,max(c.x,feed.x));
  // Store the impulse at impact so the arc survives the receding bore.
  let jet=storm*smoothstep(2.4,3.32,stage)*smoothstep(1.56,3.24,load);
  let power=wet*smoothstep(.83,4.26,load)*(.88+.12*turbulence)*(1.+.26*jet);
  if(reset<.5&&old.z>0.&&age<3.42){
    // Give a rising bore several frames to load the same jet. A latched
    // launch continues even after this part of the ledge has drained.
    if(age<.23&&power>old.z){
      return vec4f(old.x,mix(old.y,stage,.24),power,old.w);
    }
    return old;
  }
  if(power<.22){return vec4f(0.);}
  let seed=fract(.618034*wall.x+.131*floor(t*1.4));
  let lead=min(.96,skip)*(.49+.37*seed);
  return vec4f(t-lead,stage,power,seed);
}`)

const path=wgsl(`
fn impactOrigin(s:vec4f,g:vec4f)->vec2f{
  let i=u32(s.x);
  return (vec2f(f32(i%u32(g.x)),f32(i/u32(g.x)))+.5-.5*g.xy)*g.z;
}
// Adjacent cells launch in knots. Both the sheet and its detached
// spray share these gaps, with a weaker fringe between the cores.
fn impactKnot(p:vec2f,t:f32)->f32{
  let swell=sin(2.42*p.x+1.91*p.y+.65*sin(3.4*p.y)+1.46*t);
  let rib=sin(-4.81*p.x+4.31*p.y+.83*t);
  return smoothstep(-.45,.67,.71*swell+.42*rib);
}
fn impactKick(p:vec2f,h:vec4f,n:vec2f)->vec3f{
  let fold=sin(3.32*p.x+2.85*p.y+sin(5.7*p.y)+h.x);
  let fan=sin(2.28*p.y-1.89*p.x+.8*h.x);
  let u=(1.94+2.27*h.z)*(1.+.44*fan);
  let horizontal=-n*u+vec2f(-n.y,n.x)*(2.37*fold+1.8*(h.w-.5));
  let crest=impactKnot(p,h.x);
  let lift=(5.4+9.7*h.z)*(.88+.13*fold+.14*(h.w-.44))*(.46+.51*crest);
  return vec3f(horizontal.x,lift,horizontal.y);
}
`)

// A wall jet feeds from the base while its head follows a ballistic
// arc. Each cross section has its own launch time. Wind entrains the
// tip first, pulling the column apart as the pressure falls.
const column=wgslFn(`fn impactColumn(q:vec2f,h:vec4f,s:vec4f,g:vec4f,t:f32)->vec4f{
  let elapsed=t-h.x;
  if(h.z<=0.||elapsed<0.||elapsed>=3.42){return vec4f(0.);}
  let p=impactOrigin(s,g);
  let jet=impactKick(p,h,s.zw);
  let knot=impactKnot(p,h.x);
  let tangent=vec2f(-s.w,s.z);
  let u=q.y+.5;
  let feed=(1.-u)*(.76+.46*h.w);
  let age=max(0.,elapsed-feed);
  let speed=jet.y*(.57+.36*u+.057*sin(6.*u+29.*h.w)+.048*sin(q.x*5.+23.*h.w));
  let y=age*(speed-4.905*age);
  let travel=(1.-exp(-.48*age))/.48;
  let fringe=sin(13.*u+36.*h.w-3.*age);
  let radius=(2.2*g.z+.72*age)*(.95+.21*fringe+.22*sin(25.*u+17.*h.w));
  let drift=vec2f(6.5,4.1)*(age-travel);
  let xz=p+jet.xz*(.53+.27*knot)*travel+drift+tangent*(q.x*radius+.28*age*fringe);
  let fade=smoothstep(.0,.13,age)*(1.-smoothstep(.45,1.26,age));
  return vec4f(xz.x,h.y+y,xz.y,h.z*fade*(.24+.76*knot)*smoothstep(.0,.14,u));
}`,[path])

// Integrate an irregular cross section along the viewing chord.
// One upstream density sample darkens the core and leaves a lit rim.
const aerated=wgslFn(`fn sprayColumn(q:vec2f,age:f32,seed:f32,p:vec3f,eye:vec3f,sun:vec3f,
    volume:texture_3d<f32>,smp:sampler)->vec4f{
  let drift=vec3f(1.7,5.4,1.5)*age;
  let axis=(p-drift)*vec3f(.32,.23,.32)+vec3f(.12*q.x,.18*q.y,.13*seed);
  let a=textureSampleLevel(volume,smp,axis,0.);
  let b=textureSampleLevel(volume,smp,axis*vec3f(2.68,2.13,1.)+.12*a.rgb,0.);
  let fuzz=textureSampleLevel(volume,smp,axis*vec3f(6.,5.,1.)+.16*b.gba,0.);
  let rib=abs(q.x*2.-1.+1.04*(a.r-.5)+.73*(b.b-.5));
  let chord=sqrt(saturate(1.-rib*rib));
  let head=smoothstep(.38,1.,q.y);
  let edge=(1.-smoothstep(.69,1.,abs(q.x*2.-1.)))*(1.-smoothstep(.81,1.,q.y));
  let crumble=smoothstep(4.,13.,p.y);
  let mass=.37*a.g+.42*b.r+.43*fuzz.b+.31*chord-.19*head-.13*age
    +(.12+.29*crumble)*(fuzz.a-.51)-.17*crumble;
  let shadow=textureSampleLevel(volume,smp,axis+.085*sun,0.).g;
  // The last water to leave the wall has no coherent core.
  // Break up isolated spans before their silhouettes reveal the grid.
  let drain=smoothstep(.83,1.68,age);
  let voids=.39*drain+.23*abs(rib)+.13*(1.-edge);
  let depth=chord*edge*smoothstep(.39,.79,mass-voids+.46*(fuzz.r-.5));
  let light=exp(-1.95*shadow*depth);
  let rim=pow(saturate(dot(normalize(p-eye),sun)),3.);
  let color=vec3f(.15,.24,.29)+vec3f(.89,1.,1.04)*(.52+.84*fuzz.g)*light*(1.+rim*.51);
  return vec4f(color,1.-exp(-1.73*depth));
}`)

// Time runs down the ribbon. A short burst leaves a progressively wider,
// serrated crest and tears away from its root as the source subsides.
const ribbon=wgslFn(`fn impactRibbon(q:vec2f,h:vec4f,s:vec4f,g:vec4f,t:f32)->vec4f{
  let elapsed=t-h.x;
  if(h.z<=0.||elapsed<0.||elapsed>1.91){return vec4f(0.);}
  let x=q.x;
  let u=q.y+.5;
  let p=impactOrigin(s,g);
  let n=s.zw;
  let tangent=vec2f(-n.y,n.x);
  let jet=impactKick(p,h,n);
  let vein=sin(7.*x+31.*h.w+.81*sin(3.*x+49.*h.w));
  let age=max(0.,elapsed-(1.-u)*(.54+.31*h.w));
  let speed=jet.y*(.58+.42*u+.088*vein);
  let twist=sin(u*11.+h.w*26.+age*3.)+.53*sin(u*24.-age*4.);
  let spread=x*(1.31*g.z+age*(1.47+.5*vein))+.23*age*twist;
  let drift=vec2f(2.34,1.26)*age*age;
  let xz=p+jet.xz*age+tangent*spread+drift-n*(.04+.092*twist+.29*age*x*x);
  let y=h.y+age*(speed-4.905*age);
  let fade=smoothstep(.0,.078,age)*(1.-smoothstep(.47,1.91,elapsed));
  return vec4f(xz.x,y,xz.y,h.z*fade*(.31+.69*impactKnot(p,h.x))*smoothstep(.0,.22,u));
}`,[path])

const film=wgslFn(`fn impactFilm(p:vec3f,eye:vec3f,q:vec2f,age:f32,seed:f32,
    sun:vec3f,volume:texture_3d<f32>,smp:sampler)->vec4f{
  let ray=normalize(p-eye);
  let normal=cross(dpdx(p),dpdy(p));
  let n=normal*inverseSqrt(max(dot(normal,normal),1e-16));
  let st=vec3f(q.x*.22+seed*12.,q.y*.45-age*.14,seed+.19*age);
  let a=textureSampleLevel(volume,smp,st,0.);
  let b=textureSampleLevel(volume,smp,st*vec3f(3.3,1.58,1.34)+.125*a.rga,0.);
  let fine=textureSampleLevel(volume,smp,st*vec3f(7.,4.,2.)+.17*b.rgb,0.);
  let fringe=abs(2.*q.x-1.);
  let tear=.41*a.r+.18*a.b+.19*b.g+.15*fine.r+.16*b.b;
  let veil=smoothstep(.23,.52,tear-.21*fringe-.13*q.y-.11*age);
  if(veil<=0.){return vec4f(0.);}
  let rim=pow(saturate(dot(ray,sun)),4.);
  let lace=smoothstep(.11,.39,abs(b.r-.55)+.15*fine.b);
  let foam=saturate(.23+.61*q.y+.51*lace+.18*(fine.r-.48));
  let tint=mix(vec3f(.065,.31,.36),vec3f(1.14,1.32,1.42),foam);
  let key=.63+.33*abs(n.y)+.29*b.r+.47*rim;
  let boundary=1.-smoothstep(.53,1.,max(fringe,q.y));
  let ripple=textureSampleLevel(volume,smp,vec3f(.217,.133,.184)*(p-vec3f(2.,3.,1.)*age),0.);
  let breakup=smoothstep(.28,.77,.49*ripple.r+.37*ripple.g+.23*fine.b);
  return vec4f(tint*key,veil*boundary*(.36+.36*lace)*breakup);
}`)

const parcels=128
const spray=wgslFn(`fn impactParcel(q:vec2f,id:u32,h:vec4f,s:vec4f,g:vec4f,t:f32,cam:mat4x4f,storm:f32)->vec4f{
  let elapsed=t-h.x;
  if(h.z<=0.||elapsed<0.||elapsed>3.42){return vec4f(0.);}
  var hash=vec4u(id)*vec4u(747796405u,2246822519u,1274126177u,3266489917u)+2891336453u;
  hash=(hash^(hash>>vec4u(16u)))*2246822519u;
  let r=vec4f(hash^(hash>>vec4u(13u)))*(1./4294967296.);
  let slot=id%128u;
  // Neighbouring launch sites share a broad mist envelope. Use two
  // low-density parcels per site and keep the fine jets independent.
  if(storm>.5&&slot>1u&&slot<10u){return vec4f(0.);}
  let mist=slot<10u;
  let fleck=slot<select(24u,37u,storm>.5);
  let age=elapsed-r.z*.69;
  if(age<=0.){return vec4f(0.);}
  let p=impactOrigin(s,g);
  let jet=impactKick(p,h,s.zw);
  let core=impactKnot(p,h.x);
  let speed=jet.y*(.69+.46*r.y-.19*r.z);
  let lateral=jet.xz+(r.xw-.5)*vec2f(4.9,3.81)*mix(1.,.35+1.05*r.z,storm);
  let wind=vec2f(7.8,4.96)+vec2f(1.61,.65)*sin(3.7*p.y-2.3*p.x+.8*age);
  let drag=select(.62-storm*.39*select(0.,1.,fleck),1.06+.44*r.z,mist);
  let travel=(1.-exp(-drag*age))/drag;
  let eddy=sin(4.6*age+2.95*p.x+2.17*p.y);
  let xz=p+lateral*travel+wind*(age-travel)+g.z*(r.zw-.5)
    +select(.0,.41,mist)*vec2f(-eddy,.63*eddy)*age;
  let y=h.y+select(age*(speed-4.905*age),speed*travel-.86*age+.41*eddy*age,mist);
  let centre=vec3f(xz.x,y,xz.y);
  let depth=dot(cam[3].xyz-centre,cam[2].xyz);
  let fade=smoothstep(.0,.085,age)*(1.-smoothstep(1.61,3.42,elapsed))
    *smoothstep(.18,1.62,depth)*smoothstep(-.16,.36,y-h.y);
  if(fade<=0.){return vec4f(0.);}
  let velocity=mix(lateral,wind,1.-exp(-drag*age));
  let v=vec3f(velocity.x,speed-9.81*age,velocity.y);
  let plane=vec2f(dot(v,cam[0].xyz),dot(v,cam[1].xyz));
  let axis=plane/max(.01,length(plane));
  let size=select(select(.007+.019*r.x*r.x,.027+.114*r.w*r.w,fleck),.41+.61*age+.29*r.x,mist);
  let stretch=select(.089*length(plane),.64,mist);
  // Exposure stretches rain along projected travel. The coarse parcels
  // are fingers of a sheet with a narrow cross section, even at the apex.
  let thin=smoothstep(4.,15.,y);
  let width=select(select(.48,mix(.53,.11,thin),fleck),.39,mist);
  let spread=select(select(.36+1.22*r.y*r.y,.46+1.79*r.x*r.x,fleck),.85,mist);
  let streak=select(min(2.6,select(.14,.071,fleck)*length(plane)),.76,mist);
  let torn=axis*q.y*(width+streak)+vec2f(axis.y,-axis.x)*q.x*width;
  let local=mix(q+stretch*axis*dot(axis,q),torn,storm);
  let point=centre+(local.x*cam[0].xyz+local.y*cam[1].xyz)*size*sqrt(fade)*mix(1.,spread,storm);
  return vec4f(point,fade*h.z*(.075+.925*core)*select(select(.83,.58,fleck),mix(.034,.048,storm),mist));
}`,[path])

const veil=wgslFn(`fn impactVeil(q:vec2f,seed:f32,slot:f32,age:f32,p:vec3f,eye:vec3f,
    sun:vec3f,volume:texture_3d<f32>,smp:sampler,storm:f32)->vec4f{
  let d=dot(q,q);
  if(d>=1.){return vec4f(0.);}
  let edge=1.-d;
  let rim=pow(saturate(dot(normalize(p-eye),sun)),5.);
  var density=1.;
  if(slot<mix(24.,37.,storm)){
    let st=vec3f(.46*q+fract(seed*vec2f(.618034,.31018)),fract(seed*.2431)+.19*age);
    let a=textureSampleLevel(volume,smp,st,0.);
    density=smoothstep(.21,.74,a.r+.42*a.g-.29*d)*(.47+.81*a.b);
    if(storm>.5&&slot>=10.){
      let grain=textureSampleLevel(volume,smp,st*vec3f(4.6,1.44,2.)+.082*a.gba,0.);
      let fibres=textureSampleLevel(volume,smp,st*vec3f(2.1,.68,1.)+.061*grain.rgb,0.);
      let pores=smoothstep(.29,.64,.53*a.r+.32*grain.g+.28*grain.a-.27*d);
      density=pores*sqrt(1.-d)*(.22+1.36*smoothstep(.42,.72,fibres.g+.17*grain.b));
    }
    if(slot<10.){
      // A wind-sheared turbulent density field shared across billboards
      // keeps the mist continuous as individual parcels cross.
      let w=vec3f(p.x-3.3*age-.35*p.y,p.y-1.76*age,p.z-1.62*age)*vec3f(.088,.15,.112);
      let b=textureSampleLevel(volume,smp,w,0.);
      let c=textureSampleLevel(volume,smp,2.51*w+.21*b.gba,0.);
      density*=1.94*smoothstep(.395,.7,.5*b.r+.33*b.g+.24*c.r+.083*c.b);
    }
  }
  let light=vec3f(.74,.95,1.1)+vec3f(1.56,1.57,1.45)*rim;
  return vec4f(light*select(.95,1.35,slot>=24.),edge*density);
}`)

/** Sparse spray from fixed, steep bed rises. Supply RiverField's original
 * state and foam buffers. update() then prepare() once per simulated frame.
 * Zero relief is allowed and results in no draws or compute submissions. */
export function createImpactPlumes(scene:Scene,source:RiverSource,
    options:RiverLayout & {lighting?:WaterLightingOptions;windTorn?:boolean}={}){
  const {state,foam}=source
  const {width,height,dx,grid:layout}=riverLayout(source,options)
  const {n,buffer}=sitesFor(state,width,height,dx)
  const time=uniform(0),reset=uniform(1),skip=uniform(0),grid=uniform(layout)
  const events=new StorageBufferAttribute(Math.max(1,n),4)
  const storm=float(Number(!!options.windTorn))
  const wall=storage(buffer,'vec4').toReadOnly()
  const water=storage(state,'vec4').toReadOnly(),air=storage(foam,'vec4').toReadOnly()
  const write=storage(events,'vec4'),read=storage(events,'vec4').toReadOnly()
  const pass=Fn(()=>{
    const i=instanceIndex
    const s=wall.element(i).toVar()
    const toe=uint(s.x),head=uint(s.y)
    const current=write.element(i)
    current.assign(launch(current,water.element(toe),water.element(head),air.element(toe),s,time,reset,skip,storm))
  })().compute(Math.max(n,1)).setName('Latch cliff impact plumes')

  const noise=noiseVolume(),volume=texture3D(noise)
  function layer(sheet:boolean){
    const geometry=new InstancedBufferGeometry()
    const plane=sheet?new PlaneGeometry(2,1,6,20):new PlaneGeometry(2,2)
    geometry.setIndex(plane.index)
    geometry.setAttribute('position',plane.attributes.position)
    geometry.setAttribute('uv',plane.attributes.uv)
    geometry.instanceCount=sheet?n:n*parcels
    const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
    if(sheet){material.side=DoubleSide;material.forceSinglePass=true}
    const id=instanceIndex
    const j=sheet?id:id.div(uint(parcels))
    const h=read.element(j),s=wall.element(j)
    const args={q:positionGeometry.xy,h,s,t:time,g:grid}
    const pos=(sheet?(options.windTorn?column:ribbon)(args):spray({...args,id,cam:cameraWorldMatrix,storm})) as Node<'vec4'>
    const sun=bindLighting(options.lighting)?.sun??vec3(-.6,.32,-.73).normalize()
    const common={sun,p:positionWorld,eye:cameraPosition,volume,smp:volume,age:time.sub(varying(h.x))}
    const color=(sheet?(options.windTorn?aerated:film)({...common,q:uv(),seed:varying(h.w)}):
      veil({...common,storm,q:uv().mul(2).sub(1),seed:varying(float(id)),slot:varying(float(id.mod(uint(parcels))))})) as Node<'vec4'>
    material.positionNode=pos.xyz
    material.colorNode=color.xyz
    lightSpray(material,options.lighting)
    material.opacityNode=varying(pos.w).mul(color.w).min(1)
    const mesh=new Mesh(geometry,material)
    mesh.name=sheet?'Rebounding sheets':'Wind-torn plumes'
    mesh.renderOrder=sheet?3:4
    mesh.frustumCulled=false
    mesh.visible=false
    scene.add(mesh)
    return mesh
  }
  const layers=[layer(true),layer(false)]
  let owner:WebGPURenderer|undefined,disposed=false,enabled=false,previous=-1
  function visible(flag:boolean){for(const mesh of layers)mesh.visible=flag}
  return {
    mesh:layers[0],objects:layers,
    get time(){return time.value},
    update(_renderer:WebGPURenderer,t:number,{enabled:show=true}:{enabled?:boolean}={}){
      if(disposed)throw Error('Impact plumes disposed')
      if(!Number.isFinite(t)||t<0)throw RangeError('Invalid plume time')
      if(!enabled||!show||t<previous)reset.value=1
      time.value=t
      enabled=show
      visible(n>0&&show&&previous>=0&&reset.value===0)
    },
    prepare(renderer:WebGPURenderer,_camera:Camera){
      if(disposed)throw Error('Impact plumes disposed')
      if(!enabled||!n)return
      if(!renderer.hasInitialized())throw Error('Initialize renderer before preparing plumes')
      if(owner&&owner!==renderer)throw Error('Impact plumes belong to another renderer')
      if(previous===time.value&&reset.value===0)return
      owner=renderer
      const gap=reset.value?time.value:time.value-previous
      skip.value=gap>.25?gap:0
      renderer.compute(pass)
      previous=time.value
      reset.value=0
      visible(true)
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const mesh of layers){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
      pass.dispose()
      noise.dispose()
      events.dispose()
      buffer.dispose()
    },
  }
}

