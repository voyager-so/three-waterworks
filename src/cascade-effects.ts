import {
  InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial,
  PlaneGeometry, Vector4, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, instanceIndex, storage, uint, cameraProjectionMatrix, cameraWorldMatrix, screenUV,
  positionGeometry, positionWorld, uniform, uv, varying, vec2, vec3, texture, texture3D, wgsl, wgslFn,
} from 'three/tsl'
import { history, landingMap, type LandingMap } from './cascade-landing.js'
import { bins, hz } from './cascade-launch.js'
import { swashTexture } from './coast/swash.js'
import { bindLighting, lightSpray } from './lighting.js'
import { flight, sprayCloud, sprayParticles } from './spray-cloud.js'
import { noiseVolume } from './noise-volume.js'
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

// Fresh entrainment lifts a roller for about an eighth of a second.
// The longer-lived film travels with the diverging surface current.
const boil=wgslFn(`fn cascadeBoil(q:vec3f,t:f32,water:vec4f)->vec3f{
  let p=q.xz;
  let current=p-vec2f(.16*sin(1.8*p.x+2.1*t),1.34*t);
  let lumps=poolNoise(current*1.32);
  let curl=poolNoise(current*2.63+lumps);
  let cap=smoothstep(.13,.96,.6*lumps+.4*curl);
  let lift=1.-exp(-1.58*water.x);
  let film=1.-exp(-.92*water.y);
  let h=water.z+.012+lift*(1.-.84*smoothstep(.04,.61,water.z))*(.1+.51*cap)
    +.051*film*(curl+.57*lumps-.34);
  return vec3f(p.x,h,p.y);
}`,[hash])

const froth=(high:boolean)=>wgslFn(`fn cascadeFroth(p:vec3f,t:f32,control:vec4f,z0:f32,sun:vec3f,water:vec4f
  ${high?',tile:texture_2d<f32>,smp:sampler':''})->vec4f{
  let q=p.xz-vec2f(0.,z0);
  let edge=max(abs(q.x)-control.x,0.);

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
  let warp=drift+vec2f(.26,-.47)*p.y+vec2f(.48,.37)*(vec2f(eddy,fold)-.5);
  let tuft=poolNoise(warp*2.76);
  let cell=poolNoise(warp*9.8+.46*tuft);
  let grain=poolNoise(warp*32.+.83*cell);
  let specks=mix(poolNoise(warp*93.+grain),.5,smoothstep(.005,.025,length(fwidth(warp))));
  let limit=1.-smoothstep(4.46,5.86,max(edge,abs(q.y)));
  let impact=1.-exp(-1.31*water.x);
  let path=1.-exp(-1.42*water.y-.48*water.x);
  let mass=.41*eddy+.24*fold+.35*tuft;
  let breakup=.47*cell+.31*grain+.22*specks;
  let cloud=impact*(.54*tuft+.46*grain-.5);
  ${high?`
  let pores=textureSample(tile,smp,(warp+.082*vec2f(tuft,cell))*.29);
  let beads=textureSample(tile,smp,warp*.84+.045*vec2f(cell,tuft));
  let wall=.46-.6*pores.r-.3*pores.g-.1*beads.g;
  let rim=.32*(pores.a-.61*pores.b)+.17*(beads.a-.61*beads.b);
  `:'let wall=0.; let rim=0.;'}
  let density=.30*impact+.41*path+.95*(mass-.5)+.57*(breakup-.5)+.41*wall+.19*rim+cloud;
  let foam=smoothstep(.137,.307,density);
  let flakes=smoothstep(.66,.86,grain*.38+specks*.62+.42*rim);
  let cover=saturate(foam+.82*flakes);
  let normal=normalize(cross(dpdx(p),dpdy(p)));
  let diffuse=saturate(dot(normal*sign(normal.y),sun));
  let relief=clamp(.41+.12*diffuse+.27*impact+.67*(breakup-.5)+.38*rim+.91*cloud,.25,1.32);
  let bubbles=mix(vec3f(.29,.48,.5),vec3f(1.16,1.3,1.31),saturate(.36+.57*mass+.69*(grain-.5)));
  let tint=mix(vec3f(.052,.32,.28),bubbles*relief,cover);
  let alpha=limit*saturate((.17*path+cover*smoothstep(.025,.49,path))*control.w);
  return vec4f(tint,alpha);
}`,[hash])

// The incident record lives longer than its bubbles and mist. Every
// particle keeps that record's time, origin and impulse for its whole life.
const animate=wgslFn(`fn cascadeBubbles(
  p:vec3f,v:vec4f,r:vec4f,t:f32,cam:mat4x4f,control:vec4f,z0:f32,
  hit:vec4f,incident:vec4f,nominal:f32
)->vec4f{
  let age=t-hit.w;
  let energy=incident.w*incident.y/13.65;
  let life=2.22*(.68+.32*r.z);
  if(age<0.||age>=life||energy<.032||abs(hit.w*60.-nominal)>42.){return vec4f(0.);}
  let phase=age/life;
  let activity=smoothstep(0.,.048,phase)*(1.-smoothstep(.52,1.,phase));
  let strength=1.-exp(-1.17*energy);
  let angle=v.w*6.283185+3.5*(poolHash(vec2f(nominal,r.x*97.))-.5);
  let gain=clamp(incident.y/13.65,.32,1.45)*(.36+.81*strength);
  let velocity=(vec3f(sin(angle)*v.x,0.,cos(angle)*v.x)+vec3f(incident.x,0.,incident.z*.33))*gain;
  let seed=hit.xyz+vec3f(r.x-.5,.16,r.y-.5)*.27;
  let air=1.-exp(-age);
  let gust=sin(1.8*seed.x+1.6*t-2.1*age);
  var center=seed+velocity*air;
  center.y-=.09+4.*phase*(1.-phase)*(.35+1.38*r.z)*gain;
  center.x+=.19*gust*air;
  center.z+=phase*1.28;
  let billboard=cam[0].xyz*p.x+cam[1].xyz*p.y;
  let proximity=smoothstep(.26,1.72,distance(cam[3].xyz,center+vec3f(0.,0.,z0)));
  return vec4f(center+billboard*r.w*3.4*activity,activity*strength*min(1.,control.w)*proximity);
}`,[hash])

// Resolve drops and entrained mist into the same optical depth. Broad
// drops burst low over the impact. A fine tail escapes on a higher arc.
const launch=wgslFn(`fn plungeSpray(hit:vec4f,incident:vec4f,nominal:f32,id:u32,
    mist:bool,t:f32,z0:f32)->mat3x3f{
  let age=t-hit.w;
  let energy=incident.w*incident.y/13.65;
  if(age<0.||energy<.032||abs(hit.w*60.-nominal)>42.){return mat3x3f();}
  let r=spraySeed(id+bitcast<u32>(nominal)*47u);
  let a=spraySeed(id*31u+bitcast<u32>(nominal)*13u);
  let strength=1.-exp(-1.17*energy);
  let angle=r.x*6.283185;
  let radial=vec3f(sin(angle),0.,cos(angle));
  let gain=clamp(incident.y/13.65,.32,1.45)*(.59+.6*strength);
  let origin=hit.xyz+vec3f((a.x-.5)*.29,.054,z0+(a.y-.5)*.31);
  let gust=sin(1.42*hit.x+1.8*hit.w);
  let flow=vec3f(incident.x,0.,incident.z*.28);
  if(mist){
    let life=1.22+1.04*r.y;
    if(age>=life){return mat3x3f();}
    let f=age/life;
    let fade=smoothstep(0.,.10,age)*(1.-smoothstep(.21,1.,f));
    let wind=vec3f(.88+.36*gust,2.92+.81*a.z,.65);
    let v=flow+gain*(radial*(.56+3.5*r.z)+vec3f(0.,1.71+3.62*r.w,0.));
    let size=(.26+.34*a.w)*(.67+1.03*age);
    return sprayFlight(origin,v,age,4.1,wind,size,.085*fade*strength/(1.+1.32*age));
  }
  let plume=smoothstep(.60,1.,r.w);
  // A packet throws a coherent fan. Neighbouring bursts expand
  // together before the smallest droplets separate at the apex.
  let burst=poolNoise(vec2f(2.1*hit.x,6.4*hit.w)+.7*hit.z);
  let lift=(2.12+3.85*r.y*r.y-1.06*plume)*(.55+.78*burst);
  let spread=radial*(.34+3.24*r.z*(1.-.48*plume));
  let v=flow+gain*(spread+vec3f(0.,lift,.17+1.17*plume));
  let life=min(.94,.18*v.y+.13);
  if(age>=life){return mat3x3f();}
  let fade=smoothstep(0.,.043,age)*(1.-smoothstep(.51,1.,age/life));
  let size=.0028+.007*r.w*r.w+plume*(.056+.069*a.z+.082*age);
  let tau=mix(2.15,.35,smoothstep(.0,.04,plume))*strength*fade*(.23+1.51*burst);
  return sprayFlight(origin,v,age,.7+1.51*plume,vec3f(.98+.42*gust,0.,.39),size,tau);
}`,[flight,hash])

const prism=wgslFn(`fn plungeLight(st:vec2f,cam:mat4x4f,projection:mat4x4f,sun:vec3f)->vec3f{
  let xy=(st-.5)*vec2f(2.,-2.)/vec2f(projection[0].x,projection[1].y);
  let view=normalize((cam*vec4f(xy,-1.,0.)).xyz);
  let offset=(vec3f(.743,.753,.765)-dot(-view,sun))*119.;
  // Keep the warm scattering local to the plume. A narrow spectral
  // peak follows the antisolar angle as the camera moves.
  return vec3f(.99,.99,1.02)+exp(-offset*offset)*.52;
}`)

function poolState(config:CascadeSettings,landings:LandingMap){
  return {
    tile:config.quality==='low'?undefined:texture(swashTexture()),
    landings,
    time:uniform(0),
    control:uniform(new Vector4(config.width*.5,Math.sqrt(config.height/10),config.discharge,1)),
    z0:uniform(impactZ(config)),
  }
}
type Pool=ReturnType<typeof poolState>

function aeration(pool:Pool,sun:Node<'vec3'>,low:boolean) {
  const geometry=new PlaneGeometry(pool.control.value.x*2+12,12,low?96:192,low?60:120).rotateX(-Math.PI/2)
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const {time:t,control,z0}=pool
  // Filter the displacement across neighbouring impacts. Keep the
  // incident dose sharp in the solver and soften only its visible surface.
  const p=positionGeometry.xz
  const at=pool.landings.at
  const water=at(p).mul(.36).add(at(p.add(vec2(.17,0))).add(at(p.sub(vec2(.17,0))))
    .add(at(p.add(vec2(0,.17)))).add(at(p.sub(vec2(0,.17)))).mul(.16))
  material.positionNode=boil({q:positionGeometry,t,water}) as Node<'vec3'>
  const {tile}=pool
  const c=froth(!!tile)({p:positionWorld,t,control,z0,sun,water:varying(water),
    ...(tile?{tile,smp:tile}:{}),
  }) as Node<'vec4'>
  material.colorNode=c.xyz
  material.opacityNode=c.w
  const mesh=new Mesh(geometry,material)
  mesh.position.z=z0.value
  mesh.renderOrder=-970
  mesh.name='Cascade • aerated water'
  return mesh
}

function arrival(pool:Pool,nominal:Node<'float'>,bin:Node<'float'>){
  const index=uint(nominal.div(history).fract().mul(history).round().mod(history).mul(bins).add(bin)).mul(uint(2))
  const hits=storage(pool.landings.hits,'vec4').toReadOnly()
  return {nominal,hit:hits.element(index),incident:hits.element(index.add(uint(1)))}
}

function splash(scene:Scene,pool:Pool,settings:CascadeSettings,sun:Node<'vec3'>,low:boolean){
  const drops=low?92:352,mist=low?3:5
  // Reuse drop slots after 1.2 seconds. Mist can outlast the arc, so
  // its slots span the full arrival history in the same draw.
  const count=72*drops
  const id=instanceIndex.toFloat()
  const vapor=id.greaterThanEqual(count)
  const slot=vapor.select(id.sub(count).div(mist),id.div(drops)).floor()
  const span=vapor.select(history,72)
  const nominal=pool.time.mul(hz).add(14).sub(slot).div(span).floor().mul(span).add(slot)
  const jitter=wgslFn('fn plungeJitter(i:u32)->f32{return spraySeed(i).x;}',[flight])(instanceIndex) as Node<'float'>
  const bin=vapor.select(id.sub(count).mod(mist).add(jitter).mul(bins/mist),
    id.mod(drops).add(jitter).mul(bins/drops)).floor()
  const sample=launch({...arrival(pool,nominal,bin),id:instanceIndex,mist:vapor,t:pool.time,z0:pool.z0}) as Node<'mat3'>
  const noise=noiseVolume()
  const source=sprayParticles(count+history*mist,sample,texture3D(noise),vec3(0,0,pool.z0))
  const light=prism({st:screenUV,cam:cameraWorldMatrix,projection:cameraProjectionMatrix,sun}) as Node<'vec3'>
  const cloud=sprayCloud(scene,source,!low,settings.lighting,sun,light,true)
  cloud.mesh.name='Cascade • plunge spray'
  return {mesh:cloud.mesh,source,dispose(){cloud.dispose();noise.dispose()}}
}

function submerged(pool:Pool,perTick:number){
  const count=history*perTick
  let number=97991
  const random=()=> (number=Math.imul(1664525,number)+1013904223>>>0)/4294967296
  const geometry=new InstancedBufferGeometry()
  const plane=new PlaneGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position',plane.attributes.position)
  geometry.setAttribute('uv',plane.attributes.uv)
  const seed=new InstancedBufferAttribute(new Float32Array(count*4),4)
  const kick=new InstancedBufferAttribute(new Float32Array(count*4),4)
  for(let i=0;i<count;i++){
    const power=random()**1.5*1.51
    seed.setXYZW(i,random(),random(),random(),.011+random()**2*.041)
    kick.setXYZW(i,power,0,0,random())
  }
  geometry.setAttribute('cascadeRandom',seed)
  geometry.setAttribute('cascadeKick',kick)
  geometry.instanceCount=count
  const mat=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const point=attribute('cascadeRandom','vec4')
  const id=instanceIndex.toFloat()
  const slot=id.div(perTick).floor()
  const nominal=pool.time.mul(hz).add(14).sub(slot).div(history).floor().mul(history).add(slot)
  const bin=id.mod(perTick).add(point.x).mul(bins/perTick).floor()
  const motion=animate({p:positionGeometry,r:point,v:attribute('cascadeKick','vec4'),
    t:pool.time,cam:cameraWorldMatrix,control:pool.control,z0:pool.z0,...arrival(pool,nominal,bin)}) as Node<'vec4'>
  mat.positionNode=motion.xyz
  const dist=uv().sub(.5).length().mul(2)
  mat.color.setRGB(.21,1.18,1.05)
  mat.opacityNode=dist.oneMinus().max(0).pow(2).mul(.38).mul(varying(motion.w))
  const mesh=new Mesh(geometry,mat)
  mesh.position.z=pool.z0.value
  mesh.name='Cascade • submerged bubbles'
  mesh.renderOrder=-1001
  mesh.frustumCulled=false
  return mesh
}

/** One-way visual response to a ballistic sheet over a near-flat pool. */
export function createCascadeEffects(scene:Scene,options:Partial<CascadeSettings>={},map?:LandingMap){
  const settings=cascadeConfig(options)
  const pool=poolState(settings,map??landingMap(settings))
  const sun=bindLighting(settings.lighting)?.sun??vec3(-.60,.64,-.48).normalize()
  const low=settings.quality==='low'
  const sheet=aeration(pool,sun,low), bubbles=submerged(pool,low?12:24)
  const spray=splash(scene,pool,settings,sun,low)
  for(const mesh of [sheet,bubbles])lightSpray(mesh.material,options.lighting)
  scene.add(sheet,bubbles)
  let disposed=false
  return {
    source:spray.source,
    update(t:number,showSpray=true,foam=1,flow=pool.control.value.z){
      if(disposed)throw new Error('Cascade effects have been disposed')
      if(![t,foam,flow].every(Number.isFinite)||flow<.25||flow>1.5)throw new RangeError('Invalid cascade state')
      if(!map)pool.landings.prime(t,flow)
      pool.time.value=t
      pool.control.value.z=flow
      foam*=options.lighting?.foam??1
      pool.control.value.w=Math.max(0,foam)
      spray.mesh.visible=showSpray
      sheet.visible=bubbles.visible=foam>0
    },
    dispose(){
      if(disposed)return
      disposed=true
      pool.tile?.value.dispose()
      if(!map)pool.landings.dispose()
      spray.dispose()
      for(const mesh of [sheet,bubbles]){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
