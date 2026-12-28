import {
  InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial,
  PlaneGeometry, Vector4, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraPosition, cameraWorldMatrix, positionGeometry, positionWorld, uniform, uv,
  varying, vec3, wgsl, wgslFn,
} from 'three/tsl'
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
  let dist=length(vec2f(max(abs(p.x)-control.x,0.),p.y));
  let current=p-vec2f(.16*sin(1.8*p.x+2.1*t),1.34*t);
  let lumps=poolNoise(current*1.73);
  let curl=poolNoise(current*4.4+lumps);
  let cap=poolNoise(current*8.1+curl);
  let swell=poolNoise(vec2f(p.x*1.1,t*2.8));
  let lift=exp(-dist*dist*.88)*control.z*control.y;
  let h=.061+lift*(.01+.34*lumps*lumps+.19*curl+.086*cap+.16*swell)
    +.14*exp(-dist*.39)*(curl+.57*lumps-.61);
  return vec3f(p.x,h,p.y);
}`,[hash])

const froth=wgslFn(`fn cascadeFroth(p:vec3f,t:f32,control:vec4f,z0:f32,sun:vec3f)->vec4f{
  let q=p.xz-vec2f(0.,z0);
  let edge=max(abs(q.x)-control.x,0.);
  let width=sqrt(control.z);
  let core=length(vec2f(edge,q.y));
  // Coordinates following the diverging outflow. Downstream patches
  // stretch sideways as the plume slows and spreads into the pool.
  let along=max(0.,q.y);
  let drift=vec2f(q.x/(1.+.103*along),q.y+.09*along*along-1.64*t);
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
  let density=.24*impact+.41*path+.73*(mass-.5)+.64*(breakup-.5);
  let foam=smoothstep(.16,.38,density);
  let flakes=smoothstep(.68,.88,grain*.38+specks*.62);
  let cover=saturate(foam+.82*flakes);
  let normal=normalize(cross(dpdx(p),dpdy(p)));
  let diffuse=saturate(dot(normal*sign(normal.y),sun));
  let relief=.14+.34*diffuse+.31*smoothstep(.09,.67,p.y)+.86*(breakup-.5);
  let bubbles=mix(vec3f(.42,.77,.82),vec3f(1.48,1.66,1.69),saturate(.39+.56*mass+.74*(grain-.5)));
  let tint=mix(vec3f(.061,.57,.57),bubbles*relief,cover);
  let alpha=limit*saturate((.34*path+cover*smoothstep(.01,.31,path))*control.w);
  return vec4f(tint,alpha);
}`,[hash])

// All particle species derive age from absolute time. Distribution and
// trajectory are deterministic, including when seeking the demo backwards.
const animate=wgslFn(`fn cascadeScatter(
  p: vec3f,v: vec4f,r: vec4f,t:f32,cam:mat4x4f,control:vec4f,kind:f32
) -> vec4f {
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
  let q=p.xy;
  if(spume){
    // Short-lived tufts obscure the geometric boundary of the roller.
    center+=vec3f(0.,.16+age*(velocity.y-4.905*age),.54*age);
    radius=-radius*(.46+phase);
    let burst=poolNoise(vec2f(seed.x*1.45,(t-age)*3.));
    alpha*=.43*burst*burst*smoothstep(.01,.29,center.y)*control.z;
  }else if(mist){
    // A low rolling bank at the foot and long, thin veils downwind.
    center+=vec3f(.71*age+.36*air*gust,air*velocity.y+.22*age,.32*age);
    radius*=.58+.48*age;
    alpha*=.010*control.z;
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
    return vec4f(drop.xyz,drop.w*activity);
  }
  let billboard=cam[0].xyz*q.x+cam[1].xyz*q.y;
  return vec4f(center+billboard*radius,alpha);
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

function poolState(config:CascadeSettings){
  return {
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
  const c=froth({p:positionWorld,t,control,z0,sun}) as Node<'vec4'>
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
    const tuft=plume&&i%4!==0
    const power=drift*(plume?2.8:kind===1?4.8:1.51)
    const lift=tuft ? 2.1+1.4*random() : plume ? .26+random()**2*1.4 : .62+random()**2*4.4
    // A negative diameter tags the short-lived tuft subset of the mist draw.
    const size=tuft ? -.18-random()*.31 : plume ? .77+random()*1.37
      : kind===1 ? random() : .011+random()**2*.041
    seed.setXYZW(i,x,z,random(),size)
    kick.setXYZW(i,power*Math.sin(angle),lift,power*Math.cos(angle)+.8,random())
  }
  geometry.setAttribute('cascadeRandom',seed)
  geometry.setAttribute('cascadeKick',kick)
  geometry.instanceCount=count
  const mat=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const point=attribute('cascadeRandom','vec4')
  const motion=animate({p:positionGeometry,r:point,v:attribute('cascadeKick','vec4'),
    t:pool.time,cam:cameraWorldMatrix,control:pool.control,kind:uniform(kind)}) as Node<'vec4'>
  mat.positionNode=motion.xyz
  const dist=uv().sub(.5).length().mul(2)
  if(kind===0){
    mat.color.setRGB(.21,1.18,1.05)
    mat.opacityNode=dist.oneMinus().max(0).pow(2).mul(.38).mul(varying(motion.w))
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
      for(const mesh of [sheet,bubbles,spray,mist]){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
