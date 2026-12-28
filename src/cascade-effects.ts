import {
  InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial,
  PlaneGeometry, Vector4, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraWorldMatrix, positionGeometry, positionWorld, uniform, uv,
  varying, wgsl, wgslFn,
} from 'three/tsl'
import { lightSpray } from './lighting.js'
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
  let pulse=sin(p.x*4.+t*8.)*sin(p.y*5.3-t*6.);
  let dist=length(vec2f(max(abs(p.x)-control.x,0.),p.y));
  let falloff=exp(-dist*dist*1.24);
  let ring=.032*sin(9.*dist-11.*t+pulse)*exp(-dist*.45);
  let plume=poolNoise(p*3.2-vec2f(.92,1.77)*t);
  let h=.039+ring+falloff*(.09+.068*pulse+.19*plume)*control.z*control.y;
  return vec3f(p.x,h,p.y);
}`,[hash])

const froth=wgslFn(`fn cascadeFroth(p:vec3f,t:f32,control:vec4f,z0:f32)->vec4f{
  let q=p.xz-vec2f(0.,z0);
  let edge=max(abs(q.x)-control.x,0.);
  let fall=length(vec2f(edge,q.y));
  let drift=q-vec2f(.19*sin(q.y*2.7+t),.73*t);
  let eddy=poolNoise(drift*1.9);
  let warp=q+.28*vec2f(eddy,poolNoise(drift.yx*2.7));
  // Approximate several expanding boils under a segmented curtain. Local
  // offsets keep the rings out of phase. Their tails drift downstream.
  var bores=0.;
  for(var i=-2;i<=2;i++){
    let source=f32(i)*control.x*.49;
    let radius=length(warp-vec2f(source,0.));
    let age=fract(t*.43+source*.37-poolNoise(vec2f(source,0.)));
    let ring=(radius-age*2.91)*3.4;
    bores=max(bores,exp(-ring*ring)*smoothstep(0.,.2,age)*(1.-smoothstep(.47,1.,age)));
  }
  let tracer=poolNoise(warp*2.4-vec2f(0.,t*.98));
  let detail=poolNoise(warp*10.8-vec2f(0.,t*3.4));
  let fine=poolNoise(warp*38.6-vec2f(1.1,t*5.7))-.5;
  let flow=sqrt(control.z);
  let impact=exp(-fall*fall/(.67*flow+.11));
  let track=length(vec2f(edge*1.14,q.y*.55))+.72*max(-q.y,0.);
  let limit=1.-smoothstep(2.1,5.6,max(edge,abs(q.y)));
  let mask=exp(-track/(1.62*flow)) * limit;
  let coverage=impact*.94+mask*(.5+tracer*.58)+bores*.62;
  let foam=smoothstep(.51,.91,coverage+.68*(detail-.5)+.5*fine+.59*(eddy-.5));
  let bubbles=vec3f(.92,1.19,1.25)*(.67+tracer*.4+detail*.28+fine*.64);
  let tint=mix(vec3f(.075,.64,.65),bubbles,foam);
  let alpha=limit*clamp((foam*.94+.27*mask)*control.w,0.,1.);
  return vec4f(tint,alpha);
}`,[hash])

// All particle species derive age from absolute time. Distribution and
// trajectory are deterministic, including when seeking the demo backwards.
const animate=wgslFn(`fn cascadeScatter(
  p: vec3f,v: vec4f,r: vec4f,t:f32,cam:mat4x4f,control:vec4f,kind:f32
) -> vec4f {
  let mist=kind>1.5;
  let submerged=kind<.5;
  let gain=clamp(control.y,.3,1.5)*sqrt(control.z);
  let life=select(select(.86,3.25,mist),2.35,submerged)*(.68+.72*r.z);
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
  if(mist){
    // A low rolling bank at the foot and long, thin veils downwind.
    center+=vec3f(.71*age+.36*air*gust,air*velocity.y+.22*age,.32*age);
    radius*=.58+.48*age;
    alpha*=.024*control.z;
  }else if(submerged){
    // Ingress follows the falling jet before buoyancy brings bubbles up
    // through downstream vortices. Draw before viewport transmission.
    center.y=-.08-4.*phase*(1.-phase)*(.35+1.38*r.z)*gain;
    center.x+=.19*gust;
    center.z+=phase*1.28;
    radius*=activity*sqrt(min(1.,control.w*control.z));
  }else{
    center.y+=age*(velocity.y-4.905*age);
    let trail=side*exp(-age)+vec3f(0.,velocity.y-9.81*age,0.);
    let motion=vec2f(dot(cam[0].xyz,trail),dot(cam[1].xyz,trail));
    let dir=motion/max(length(motion),.001);
    q+=dot(dir,q)*dir*min(1.75,length(motion)*.22);
    alpha*=smoothstep(-.03,.11,center.y)*.71*control.z;
  }
  let billboard=cam[0].xyz*q.x+cam[1].xyz*q.y;
  return vec4f(center+billboard*radius,alpha);
}`)

const vapor=wgslFn(`fn cascadeVapor(uv:vec2f,s:f32,t:f32)->f32{
  let q=uv*2.-1.;
  let m=q*2.7+vec2f(s*19.,t*.43);
  let grain=poolNoise(m)+.38*poolNoise(m*2.24);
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

function aeration(pool:Pool) {
  const geometry=new PlaneGeometry(pool.control.value.x*2+12,12,156,96).rotateX(-Math.PI/2)
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const {time:t,control,z0}=pool
  material.positionNode=boil({q:positionGeometry,t,control}) as Node<'vec3'>
  const c=froth({p:positionWorld,t,control,z0}) as Node<'vec4'>
  material.colorNode=c.xyz
  material.opacityNode=c.w
  const mesh=new Mesh(geometry,material)
  mesh.position.z=z0.value
  mesh.renderOrder=-970
  mesh.name='Cascade • aerated water'
  return mesh
}

function scatter(pool:Pool,kind:0|1|2,count:number){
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
    const power=drift*(plume?2.8:kind===1?4.8:1.51)
    const lift=plume ? .26+random()**2*1.4 : .62+random()**2*4.4
    const size=plume ? .77+random()*1.37 : .011+random()**2*.041
    seed.setXYZW(i,x,z,random(),size)
    kick.setXYZW(i,power*Math.sin(angle),lift,power*Math.cos(angle)+.8,random())
  }
  geometry.setAttribute('cascadeRandom',seed)
  geometry.setAttribute('cascadeKick',kick)
  geometry.instanceCount=count
  const mat=new MeshBasicNodeMaterial({transparent:kind!==0,depthWrite:kind===0})
  const point=attribute('cascadeRandom','vec4')
  const motion=animate({p:positionGeometry,r:point,v:attribute('cascadeKick','vec4'),
    t:pool.time,cam:cameraWorldMatrix,control:pool.control,kind:uniform(kind)}) as Node<'vec4'>
  mat.positionNode=motion.xyz
  const dist=uv().sub(.5).length().mul(2)
  if(kind===0){
    mat.alphaTest=.5
    mat.opacityNode=dist.oneMinus().mul(3)
    mat.colorNode=dist.mul(1.55).add(.36)
  }else{
    mat.color.setRGB(1.01,1.19,1.21)
    const footprint=kind===2
      ? vapor({uv:uv(),s:point.z,t:pool.time}) as Node<'float'>
      : dist.oneMinus().max(0).pow(1.25)
    mat.opacityNode=varying(motion.w).mul(footprint)
  }
  const mesh=new Mesh(geometry,mat)
  mesh.position.z=pool.z0.value
  mesh.name=['Cascade • submerged bubbles','Cascade • ejected drops','Cascade • rolling mist'][kind]
  mesh.renderOrder=kind===0 ? -1 : kind+4
  mesh.frustumCulled=false
  return mesh
}

/** One-way visual response to a ballistic sheet over a near-flat pool. */
export function createCascadeEffects(scene:Scene,options:Partial<CascadeSettings>={}){
  const settings=cascadeConfig(options)
  const pool=poolState(settings)
  const sheet=aeration(pool), bubbles=scatter(pool,0,4608)
  const spray=scatter(pool,1,12288), mist=scatter(pool,2,400)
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
