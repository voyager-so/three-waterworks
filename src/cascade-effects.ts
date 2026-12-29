import {
  InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial,
  PlaneGeometry, Vector4, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraPosition, cameraWorldMatrix, positionGeometry, positionWorld, uniform, uv,
  varying, vec3, texture, texture3D, wgsl, wgslFn,
} from 'three/tsl'
import { noiseVolume } from './noise-volume.js'
import { swashTexture } from './coast/swash.js'
import { bindLighting, lightSpray } from './lighting.js'
import { impactKernel } from './impact-spray.js'
import { cascadeConfig, impactZ, type CascadeSettings } from './cascade-config.js'

// x: width/2, y: fall speed as a fraction of a ten-metre drop, z: flow,
// w: foam gain. All meshes use local coordinates around the impact point.
const hash=wgsl(`
fn poolHash(q:vec2f)->f32{
  var v=fract(q.xyx*vec3f(.1031,.11369,.13787));
  v+=dot(v,v.yzx+33.33);
  return fract((v.x+v.y)*v.z);
}
fn poolNoise(q:vec2f)->f32{
  let b=floor(q);
  let r=fract(q);
  let f=r*r*(3.-2.*r);
  return mix(mix(poolHash(b),poolHash(b+vec2f(1,0)),f.x),
    mix(poolHash(b+vec2f(0,1)),poolHash(b+vec2f(1,1)),f.x),f.y);
}
`)

const boil=wgslFn(`fn cascadeBoil(q:vec3f,t:f32,control:vec4f)->vec3f{
  let p=q.xz;
  let spread=poolNoise(vec2f(p.x*.76,t*1.21));
  let tail=max(abs(p.x)-control.x*.77,0.);
  let dist=length(vec2f(tail*1.21,p.y-.46*(spread-.5)));
  let current=p-vec2f(.16*sin(1.8*p.x+2.1*t),1.34*t);
  let lumps=poolNoise(current*1.73);
  let curl=poolNoise(current*4.4+lumps);
  let cap=poolNoise(current*8.1+curl);
  let swell=poolNoise(vec2f(p.x*1.1,t*2.8));
  let lift=exp(-dist*dist*.88)*control.z*control.y*(.61+.57*spread);
  // Air entrainment lifts an irregular downstream ridge above the plunge.
  let offset=p.y-.81-.68*(swell-.5);
  let crest=exp(-2.2*offset*offset);
  let h=.056+lift*(.04+.56*lumps*lumps+.28*curl+.14*cap+.26*swell+.37*crest)
    +.14*exp(-dist*.39)*(curl+.57*lumps-.61);
  return vec3f(p.x,h,p.y);
}`,[hash])

const froth=(high:boolean)=>wgslFn(`fn cascadeFroth(p:vec3f,t:f32,control:vec4f,z0:f32,sun:vec3f
  ${high?',tile:texture_2d<f32>,smp:sampler,volume:texture_3d<f32>,linear:sampler':''})->vec4f{
  let q=p.xz-vec2f(0.,z0);
  let edge=max(abs(q.x)-control.x,0.);
  let width=sqrt(control.z);
  let core=length(vec2f(edge,q.y));
  // Coordinates following the diverging outflow. Downstream patches
  // stretch sideways as the plume slows and spreads into the pool.
  let along=max(0.,q.y);
  // Backtrack through two recirculation cells on the sides of the jet.
  let bank=vec2f(abs(q.x)-control.x*.88,q.y-2.61);
  let angle=exp(-.36*dot(bank,bank))*(1.67+.52*sin(t*1.26));
  let spin=sin(angle);
  let turn=bank*(cos(angle)-1.)+vec2f(-bank.y,bank.x)*spin;
  let outflow=q+turn*vec2f(sign(q.x),1.)*smoothstep(0.,.83,abs(q.x));
  let drift=vec2f(outflow.x/(1.+.103*along),outflow.y+.09*along*along-1.64*t);
  let eddy=poolNoise(drift*.97);
  let fold=poolNoise(drift.yx*1.84+.76*eddy);
  let warp=drift+vec2f(.48,-.76)*p.y+vec2f(.48,.37)*(vec2f(eddy,fold)-.5);
  let tuft=poolNoise(warp*2.76);
  let cell=poolNoise(warp*9.8+.46*tuft);
  let grain=poolNoise(warp*32.+.83*cell);
  let specks=mix(poolNoise(warp*93.+grain),.5,smoothstep(.005,.025,length(fwidth(warp))));
  let reach=length(vec2f(edge*1.27,q.y*.74))+1.33*max(-q.y,0.);
  let limit=1.-smoothstep(4.6,5.9,max(edge,abs(q.y)));
  let impact=exp(-core*core/(1.75*width));
  let path=exp(-reach/(2.62*width));
  let mass=.41*eddy+.24*fold+.35*tuft;
  let breakup=.47*cell+.31*grain+.22*specks;
  ${high?`
  // Resolve the vertical rolls in three dimensions. A projection onto
  // the pool plane alone stretches one foam cell up a breaking face.
  let st=vec3f(drift.x*.28,p.y*.57+t*.29,drift.y*.26);
  let roll=textureSampleLevel(volume,linear,st,0.);
  let fine=textureSampleLevel(volume,linear,st*3.46+.19*roll.rga,0.);
  let cloud=(.53*roll.r+.32*fine.g+.15*roll.g-.5)*impact;
  let pores=textureSample(tile,smp,(warp+.082*vec2f(tuft,cell)+.17*roll.rg)*.29);
  let beads=textureSample(tile,smp,warp*.84+.045*vec2f(cell,tuft));
  let wall=.46-.6*pores.r-.3*pores.g-.1*beads.g;
  let rim=.32*(pores.a-.61*pores.b)+.17*(beads.a-.61*beads.b);
  `:'let wall=0.; let rim=0.; let cloud=0.;'}
  let density=.33*impact+.54*path+.95*(mass-.5)+.57*(breakup-.5)+.41*wall+.19*rim+cloud;
  let foam=smoothstep(.137,.307,density);
  let flakes=smoothstep(.66,.86,grain*.38+specks*.62+.42*rim);
  let cover=saturate(foam+.82*flakes);
  let normal=normalize(cross(dpdx(p),dpdy(p)));
  let diffuse=saturate(dot(normal*sign(normal.y),sun));
  let relief=clamp(.32+.23*diffuse+.34*smoothstep(.06,.74,p.y)+.83*(breakup-.5)+.38*rim+1.36*cloud,.21,1.32);
  let bubbles=mix(vec3f(.29,.48,.5),vec3f(1.16,1.3,1.31),saturate(.36+.57*mass+.69*(grain-.5)));
  let tint=mix(vec3f(.052,.32,.28),bubbles*relief,cover);
  let alpha=limit*saturate((.37*path+cover*smoothstep(.016,.29,path))*control.w);
  return vec4f(tint,alpha);
}`,[hash])

// All particle species derive age from absolute time. Distribution and
// trajectory are deterministic, including when seeking the demo backwards.
const slices=18
const animate=wgslFn(`fn cascadeScatter(
  p: vec3f,v: vec4f,r: vec4f,t:f32,cam:mat4x4f,control:vec4f,kind:f32,z0:f32
) -> vec4f {
  // A back-to-front stack of view-aligned sections through one
  // volume. A section's opacity uses its physical spacing in metres.
  if(kind>2.5&&r.w>0.){
    let extent=vec3f(control.x+3.1,2.99,5.57);
    let span=dot(abs(cam[2].xyz),extent);
    let origin=vec3f(.0,2.95,3.42)+cam[2].xyz*(2.*r.x-1.)*span;
    let right=cam[0].xyz;
    let up=cam[1].xyz;
    let size=vec2f(dot(abs(right),extent),dot(abs(up),extent));
    // Clip the view-aligned rectangle to the plume's Z interval. On
    // oblique views the outer sections only cross a corner of the bank.
    let direction=vec2f(right.z,up.z);
    let margin=abs(direction.yx)*size.yx;
    let bound=select(vec2f(.00001),direction,abs(direction)>vec2f(.00001));
    let a=(-2.01-origin.z-margin)/bound;
    let b=(8.82-origin.z+margin)/bound;
    let low=select(-size,clamp(min(a,b),-size,size),abs(direction)>vec2f(.00001));
    let high=select(size,clamp(max(a,b),-size,size),abs(direction)>vec2f(.00001));
    let uv=mix(low,high,p.xy+.5);
    let point=origin+right*uv.x+up*uv.y;
    return vec4f(point,2.*span*control.z/${slices}.);
  }
  let mist=kind>1.5;
  let spume=mist&&r.w<0.;
  let submerged=kind<.5;
  let gain=clamp(control.y,.3,1.5)*sqrt(control.z);
  let life=select(select(.97,3.25,mist && !spume),2.35,submerged)*(.68+.72*r.z);
  let phase=fract(v.w+t/life);
  let age=life*phase;
  let activity=smoothstep(0.,.09,phase)*(1.-smoothstep(.66,1.,phase));
  let velocity=vec3f(v.x,v.y,v.z)*gain;
  let seed=vec3f(r.x*control.x,.045,r.y);
  let air=1.-exp(-age);
  let gust=sin(1.8*seed.x+1.6*t-2.1*age);
  let side=vec3f(velocity.x,0.,velocity.z);
  var center=seed+side*air;
  var radius=r.w;
  var alpha=activity;
  var q=p.xy;
  if(spume){
    // Short-lived tufts obscure the geometric boundary of the roller.
    let surge=poolNoise(vec2f(seed.x*.71,(t-age)*1.43));
    center+=vec3f(0.,.12+age*(velocity.y*(.69+.54*surge)-4.905*age),1.29*age);
    // Air strips the ends of the splash into an expanding fan.
    // Its long axis follows the ejection, even from an oblique view.
    let jet=vec3f(velocity.x,velocity.y*.79,velocity.z+1.29);
    let v=vec2f(dot(cam[0].xyz,jet),dot(cam[1].xyz,jet));
    let dir=v/max(.01,length(v));
    q=.63*q+dir*dot(q,dir)*(.46+.78*r.z);
    radius=-radius*(.53+.69*phase);
    let burst=poolNoise(vec2f(seed.x*1.45,(t-age)*3.));
    alpha*=(.079+.71*burst*burst)*(1.-smoothstep(.68,1.04,abs(center.x)/control.x))*smoothstep(.01,.29,center.y)*control.z;
    if(alpha<=0.){return vec4f(center,0.);}
  }else if(mist){
    // A low rolling bank at the foot and long, thin veils downwind.
    center+=vec3f(.71*age+.36*air*gust,air*velocity.y+.51*age,.32*age);
    radius*=.58+.48*age;
    alpha*=.026*control.z;
  }else if(submerged){
    // Ingress follows the falling jet before buoyancy brings bubbles up
    // through downstream vortices. Draw before viewport transmission.
    center.y=-.08-4.*phase*(1.-phase)*(.35+1.38*r.z)*gain;
    center.x+=.19*gust;
    center.z+=phase*1.28;
    radius*=6.*activity;
    alpha*=min(1.,control.w*control.z);
  }else{
    let born=t-age;
    let pulse=poolNoise(vec2f(seed.x*1.42,born*3.));
    let jet=velocity*(.64+.72*pulse);
    let wind=vec3f(1.43+.56*sin(born),0.,.41);
    let drop=impactDrop(seed,jet,control.z*(.42+.74*pulse),age,wind,
      vec3f(r.z,v.w,r.w),p.xy*2.,cam);
    if(drop.w*activity<=0.){return vec4f(seed,0.);}
    return vec4f(drop.xyz,drop.w*activity);
  }
  let billboard=cam[0].xyz*q.x+cam[1].xyz*q.y;
  let proximity=smoothstep(.26,1.72,distance(cam[3].xyz,center+vec3f(0.,0.,z0)));
  return vec4f(center+billboard*radius,alpha*proximity);
}`,[hash,impactKernel])

const vapor=wgslFn(`fn cascadeVapor(uv:vec2f,s:f32,t:f32)->f32{
  let q=uv*2.-1.;
  let m=q*2.7+vec2f(s*19.,t*.43);
  let grain=poolNoise(m)+.38*poolNoise(m*2.24);
  if(s<0.){
    let froth=poolNoise(m*6.+grain);
    return (1.-smoothstep(.46,.98,length(q)))*smoothstep(.49,.96,.59*grain+.41*froth+.34-.69*length(q));
  }
  return (1.-smoothstep(.0,.96,length(q)))*(.14+.94*grain);
}`,[hash])

// Integrate the near and far sides of a broken pocket. The source
// coordinates rotate with the world and rise with the parcel.
const pocket=wgslFn(`fn cascadeAir(q:vec2f,p:vec3f,eye:vec3f,cam:mat4x4f,r:vec4f,
    t:f32,sun:vec3f,z0:f32,halfWidth:f32,volume:texture_3d<f32>,smp:sampler)->vec4f{
  if(r.w>0.){
    let z=p.z-z0;
    if(z<=-2. || z>=8.81 || p.y<=0. || p.y>=5.81){return vec4f(0.);}
    let drift=vec3f(p.x-.49*t,p.y-.63*t,z-1.39*t);
    let edge=max(0.,abs(p.x-.14*z)-halfWidth);
    let reach=smoothstep(-2.,.26,z)*(1.-smoothstep(2.1,8.81,z));
    let y=p.y-.92-.28*z;
    let plume=reach*exp(-.48*edge*edge-y*y/(1.21+.69*max(.0,z)))
      *smoothstep(0.,.62,p.y)*(1.-smoothstep(4.4,5.81,p.y));
    if(plume<.005){return vec4f(0.);}
    let gust=textureSampleLevel(volume,smp,drift*.065,0.);
    let lace=textureSampleLevel(volume,smp,.183*drift+.19*gust.rga,0.);
    let density=.167*plume*smoothstep(.27,.73,.54*gust.r+.32*lace.g+.14*gust.a);
    if(density<=0.){return vec4f(0.);}
    let view=normalize(p-eye);
    let phase=pow(saturate(dot(view,sun)),5.);
    let axis=p.xz-p.y*sun.xz/max(.18,sun.y);
    let shaft=smoothstep(.49,.82,poolNoise(axis*.67)+.35*poolNoise(axis*2.31)-.13);
    let light=vec3f(.31,.42,.48)+vec3f(1.34,1.13,.85)*(.77*phase+1.28*shaft);
    let offset=(vec3f(.743,.753,.765)-dot(-view,sun))*119.;
    let prism=exp(-offset*offset)*.63*shaft;
    return vec4f(light+prism,density);
  }
  let r2=dot(q,q);
  if(r2>=1.){return vec4f(0.);}
  let phase=pow(saturate(dot(normalize(p-eye),sun)),5.);
  let chord=sqrt(1.-r2);
  let base=q.x*cam[0].xyz+q.y*cam[1].xyz;
  let seed=r.xyz*2.31+vec3f(-.047,.081,-.039)*t;
  var transmittance=1.;
  var color=vec3f(0.);
  for(var i=0;i<3;i++){
    let point=base+cam[2].xyz*chord*(.64-.64*f32(i));
    let st=seed+point*.21;
    let lobe=textureSampleLevel(volume,smp,st,0.);
    let fine=textureSampleLevel(volume,smp,st*3.71+.16*lobe.rga,0.);
    let density=.48*lobe.r+.34*lobe.g+.18*fine.g+.56*(fine.b-.69);
    let opacity=chord*.69*smoothstep(.41,.61,density-.29*r2);
    let exposed=saturate(.54+.55*dot(point,sun)+.42*(lobe.r-.5));
    let lit=smoothstep(.26,1.08,p.y+.53*(lobe.a-.5)+.39*exposed);
    let body=mix(vec3f(.22,.38,.41),vec3f(.89,1.03,1.09),lit);
    color+=body*(.61+.51*exposed+.26*phase+.45*(fine.g-.5))*opacity*transmittance;
    transmittance*=1.-opacity;
  }
  return vec4f(color/max(.001,1.-transmittance),1.-transmittance);
}`,[hash])

function poolState(config:CascadeSettings){
  return {
    tile:config.quality==='low'?undefined:texture(swashTexture()),
    volume:config.quality==='low'?undefined:texture3D(noiseVolume()),
    time:uniform(0),
    control:uniform(new Vector4(config.width*.5,Math.sqrt(config.height/10),config.discharge,1)),
    z0:uniform(impactZ(config)),
  }
}
type Pool=ReturnType<typeof poolState>

function aeration(pool:Pool,sun:Node<'vec3'>,low:boolean) {
  const geometry=new PlaneGeometry(pool.control.value.x*2+12,12,low?128:384,low?84:240).rotateX(-Math.PI/2)
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const {time:t,control,z0}=pool
  material.positionNode=boil({q:positionGeometry,t,control}) as Node<'vec3'>
  const {tile,volume}=pool
  const c=froth(!!tile)({p:positionWorld,t,control,z0,sun,
    ...(tile&&volume?{tile,smp:tile,volume,linear:volume}:{}),
  }) as Node<'vec4'>
  material.colorNode=c.xyz
  material.opacityNode=c.w
  const mesh=new Mesh(geometry,material)
  mesh.position.z=z0.value
  mesh.renderOrder=-970
  mesh.name='Cascade • aerated water'
  return mesh
}

function scatter(pool:Pool,kind:0|1|2,count:number,sun:Node<'vec3'>){
  let number=97991+kind
  const random=()=> (number=Math.imul(number,1664525)+1013904223>>>0)/4294967296
  const geometry=new InstancedBufferGeometry()
  const plane=new PlaneGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position',plane.attributes.position)
  geometry.setAttribute('uv',plane.attributes.uv)
  const seed=new InstancedBufferAttribute(new Float32Array(count*4),4)
  const kick=new InstancedBufferAttribute(new Float32Array(count*4),4)
  for(let i=0;i<count;i++){
    const x=random()*2-1, z=(random()-.4)*1.07
    const angle=random()*Math.PI*2, drift=random()**1.5
    const plume=kind===2
    const tuft=plume&&(pool.volume?i>=slices:i%4!==0)
    const power=drift*(plume?2.8:kind===1?4.8:1.51)
    const lift=tuft ? 2.03+2.69*random() : plume ? .26+random()**2*1.4 : .62+random()**2*4.4
    // A negative diameter tags the short-lived tuft subset of the mist draw.
    const size=tuft ? -.15-random()*.43 : plume ? .77+random()*1.37
      : kind===1 ? random() : .011+random()**2*.041
    seed.setXYZW(i,plume&&pool.volume&&!tuft?(i+.5)/slices:x,z,random(),size)
    kick.setXYZW(i,power*Math.sin(angle),lift,power*Math.cos(angle)+.8,random())
  }
  geometry.setAttribute('cascadeRandom',seed)
  geometry.setAttribute('cascadeKick',kick)
  geometry.instanceCount=count
  const mat=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const point=attribute('cascadeRandom','vec4')
  const motion=animate({p:positionGeometry,r:point,v:attribute('cascadeKick','vec4'),
    t:pool.time,cam:cameraWorldMatrix,control:pool.control,kind:uniform(kind===2&&pool.volume?3:kind),z0:pool.z0}) as Node<'vec4'>
  mat.positionNode=motion.xyz
  const dist=uv().sub(.5).length().mul(2)
  if(kind===0){
    mat.color.setRGB(.21,1.18,1.05)
    mat.opacityNode=dist.oneMinus().max(0).pow(2).mul(.38).mul(varying(motion.w))
  }else if(kind===2&&pool.volume){
    const volume=pool.volume
    const air=pocket({q:uv().sub(.5).mul(2),p:positionWorld,eye:cameraPosition,cam:cameraWorldMatrix,
      r:varying(point).setInterpolation('flat'),t:pool.time,sun,z0:pool.z0,halfWidth:pool.control.x,volume,smp:volume}) as Node<'vec4'>
    mat.colorNode=air.rgb
    mat.opacityNode=varying(motion.w).setInterpolation('flat').mul(air.w).saturate()
  }else{
    mat.color.setRGB(1.01,1.19,1.21)
    if(kind===2){
      const phase=positionWorld.sub(cameraPosition).normalize().dot(sun).max(0).pow(6)
      mat.colorNode=vec3(.57,.75,.84).add(vec3(1.38,1.17,.92).mul(phase))
    }
    const footprint=kind===2
      ? vapor({uv:uv(),s:point.w,t:pool.time}) as Node<'float'>
      : dist.oneMinus().max(0).pow(.78)
    mat.opacityNode=varying(motion.w).mul(footprint)
  }
  const mesh=new Mesh(geometry,mat)
  mesh.position.z=pool.z0.value
  mesh.name=['Cascade • submerged bubbles','Cascade • ejected drops','Cascade • rolling mist'][kind]
  mesh.renderOrder=kind===0 ? -1001 : kind+4
  mesh.frustumCulled=false
  return mesh
}

/** One-way visual response to a ballistic sheet over a near-flat pool. */
export function createCascadeEffects(scene:Scene,options:Partial<CascadeSettings>={}){
  const settings=cascadeConfig(options)
  const pool=poolState(settings)
  const sun=bindLighting(settings.lighting)?.sun??vec3(-.60,.64,-.48).normalize()
  const low=settings.quality==='low'
  const sheet=aeration(pool,sun,low), bubbles=scatter(pool,0,low?2304:4608,sun)
  const spray=scatter(pool,1,low?8192:32768,sun), mist=scatter(pool,2,low?640:1600,sun)
  for(const mesh of [sheet,bubbles,spray,mist])lightSpray(mesh.material,options.lighting)
  scene.add(sheet,bubbles,spray,mist)
  let disposed=false
  return {
    update(t:number,showSpray=true,foam=1,flow=pool.control.value.z){
      if(disposed)throw new Error('Cascade effects have been disposed')
      if(![t,foam,flow].every(Number.isFinite)||flow<.25||flow>1.5)throw new RangeError('Invalid cascade state')
      pool.time.value=t
      pool.control.value.z=flow
      foam*=options.lighting?.foam??1
      pool.control.value.w=Math.max(0,foam)
      spray.visible=mist.visible=showSpray
      sheet.visible=bubbles.visible=foam>0
    },
    dispose(){
      if(disposed)return
      disposed=true
      pool.tile?.value.dispose()
      pool.volume?.value.dispose()
      for(const mesh of [sheet,bubbles,spray,mist]){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
