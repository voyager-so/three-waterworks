import { StorageBufferAttribute, Vector4, type Camera, type Node, type Scene, type WebGPURenderer } from 'three/webgpu'
import { Fn, cameraPosition, instanceIndex, storage, texture3D, uint, uniform, vec3, vec4, wgsl, wgslFn } from 'three/tsl'
import type {WaterLightingOptions} from './lighting.js'
import {flight,sprayParticles,sprayCloud} from './spray-cloud.js'
import { noiseVolume } from './noise-volume.js'
import { riverLayout, type RiverLayout } from './river-layout.js'

/** Vehicle origin halfway between axles. Forward is local +Z. Heading
 * increases towards +X in radians. Signed speed is in metres per second. */
export interface WheelPose {x:number;z:number;heading:number;speed:number}
export interface WheelSprayOptions extends Pick<RiverLayout,'width'|'height'|'dx'> {
  lighting?:WaterLightingOptions
  quality?:'low'|'medium'|'high'|'ultra'
  track?:number
  wheelbase?:number
  radius?:number
  tireWidth?:number
}

const slots=96,drops=256
const contact=wgslFn(`fn tireContact(i:u32,pose:vec4f,body:vec4f,g:vec4f)->vec4f{
  let side=select(-1.,1.,i%2u==1u);
  let axle=select(-1.,1.,i<2u);
  let f=vec2f(sin(pose.z),cos(pose.z));
  let p=pose.xy+f*(.5*body.y*axle+.69*body.z*sign(pose.w))
    +side*vec2f(f.y,-f.x)*(.5*body.x+.47*body.w);
  let cell=floor(p/g.z+.5*g.xy);
  let q=clamp(cell,vec2f(0.),g.xy-1.);
  return vec4f(p,q.x+q.y*g.x,select(0.,1.,all(q==cell)));
}`)

const history=wgslFn(`fn tireImpulse(p:vec4f,c:vec4f,pose:vec4f,i:u32,r:f32)->vec4f{
  let side=select(-1.,1.,i%2u==1u);
  let lead=(i<2u)==(pose.w>=0.);
  let f=vec2f(sin(pose.z),cos(pose.z));
  let v=c.yz/max(.035,c.x);
  let slip=clamp(abs(pose.w)-.47*sign(pose.w)*dot(v,f),0.,12.);
  let wash=clamp(dot(v,vec2f(f.y,-f.x))*side,-2.,2.);
  let wet=p.w*smoothstep(.012,.36*r,c.x)*smoothstep(.38,2.5,abs(pose.w));
  let energy=slip*(.61+.39*smoothstep(.01,.98*r,c.x))*select(.91,1.,lead);
  return vec4f(pose.z,sign(pose.w)*energy,wet,wash);
}`)

// Retain a film on the tread and lower sill, even on the first dry
// samples on the bank. Store it at birth so drops detach in world space.
const film=wgslFn(`fn tireFilm(prior:vec4f,c:vec4f,wet:f32,speed:f32,t:f32,valid:u32)->vec4f{
  let remaining=select(0.,max(0.,prior.x-1.10*(t-prior.w)),valid>0u);
  return vec4f(max(wet,remaining),c.w,speed,t);
}`)

// The toe of the bow wave is thrown forward
// while the outer edge sheds water sideways into a trailing curl.
const motion=wgsl(`
fn tireKick(u:f32,i:u32,h:vec4f,v:vec4f)->vec3f{
  let f=vec2f(sin(v.x),cos(v.x));
  let side=select(-1.,1.,i%2u==1u);
  let outward=side*vec2f(f.y,-f.x);
  let s=abs(v.y);
  let pulse=sin(h.w*26.+f32(i)*4.2+u*9.+sin(h.w*12.7+3.*u));
  let ridge=sin(h.w*46.+f32(i)*7.+u*22.);
  let rear=(i<2u)!=(v.y>0.);
  let lift=.12+select(.43,.61,rear)*sin(.33+2.64*u)+.043*pulse+.021*ridge;
  let spread=.23+.39*sin(2.76*u)+.046*pulse;
  let planar=f*v.y*(select(.84,.98,rear)-.89*u+.036*ridge)+outward*(s*spread+.36*v.w);
  return vec3f(planar.x,s*lift,planar.y);
}
`)

// Adjacent samples leave the same sector of the moving contact patch.
// Scatter the small fragments more widely than the dense, low shoulder.
const launch=wgslFn(`fn wheelRelease(id:u32,h:vec4f,v:vec4f,film:vec4f,body:vec4f,eye:vec3f,t:f32)->mat3x3f{
  let record=id/${drops}u;
  let age=t-h.w;
  if(film.x<=0.||age<0.||age>1.18){return mat3x3f();}
  let stamp=u32(h.w*80.)*8731u;
  let r=spraySeed(id+stamp);
  let packet=spraySeed(id/8u+stamp);
  let lane=fract(packet.y+.04*r.x);
  let i=record%4u;
  let front=(i<2u)==(v.y>0.);
  let bow=front&&packet.z<.27;
  let core=id%8u<2u;
  let mist=id%8u==7u;
  let axis=vec2f(sin(v.x),cos(v.x));
  let side=vec2f(axis.y,-axis.x)*select(-1.,1.,i%2u>0u);
  let ageJitter=age+r.w*.014;
  let wind=vec3f(.44,0.,.13);
  // A wet wheel carries water around its trailing edge. Water draining
  // between axles inherits the speed of the sill, without the tread lift.
  if(id%32u>=24u){
    if(age>.62){return mat3x3f();}
    let tread=packet.y<.53;
    let sill=.5*body.y*packet.z*select(1.,-1.,i<2u);
    let along=select(sill,-body.z*sign(film.z)*(.77+.21*packet.z),tread);
    let xz=h.xz+axis*(along-.69*body.z*sign(film.z)+.048*(r.x-.5))+side*.03;
    let y=film.y+body.z*select(1.36,.63+.78*packet.w,tread);
    let travel=axis*film.z*select(.86,.12+.51*packet.x,tread)+side*(.29+min(2.86,.52*abs(film.z))*packet.w);
    let lift=select(-.37,abs(film.z)*(.23+.43*packet.w),tread);
    let speed=vec3f(travel.x,lift,travel.y)+.86*(r.xyz-.5);
    let fade=film.x*(1.-.82*v.z)*smoothstep(0.,.02,ageJitter)*(1.-smoothstep(.29,.62,age));
    return sprayFlight(vec3f(xz.x,y,xz.y),speed,ageJitter,.83,wind,.003+.011*r.z*r.z,.87*fade);
  }
  if(v.z<=0.){return mat3x3f();}
  let spread=select(0.,packet.x*.62,bow);
  let centre=h.xz+axis*(.14*(r.x-.5)+spread*sign(v.y)*.69)-side*spread;
  let start=vec3f(centre.x,h.y+.016,centre.y);
  let kick=tireKick(select(lane,.17*lane,bow),i,h,v);
  let s=min(1.,abs(v.y)*.17);
  let velocity=kick*(.77+.44*packet.w)+s*(r.xyz-.5)*select(2.76,.71,core);
  let clump=(.015+.043*packet.w)*(1.-.85*smoothstep(.03,.29,age));
  let size=select(select(.0019+.0095*r.z*r.z,clump,core),.047+.062*age,mist);
  let mass=select(select(1.42,.32,core),.009,mist)*select(1.,.37,bow);
  let fade=smoothstep(0.,.083,ageJitter)*(1.-smoothstep(.63,1.18,age));
  var drop=sprayFlight(start,velocity,ageJitter,select(.46,2.3,mist),wind,size*s,mass*v.z*fade);
  let range=distance(eye,drop[0]);
  drop[2].x=min(drop[2].x,range*select(.005,.014,core||mist));
  drop[2].y*=smoothstep(.43,1.48,range);
  return drop;
}`,[motion,flight])

/** Record four wet contacts per simulation tick. No readback or forces
 * on the solver. Use an identity scene transform and an initialized renderer. */
export function createWheelSpray(scene:Scene,state:StorageBufferAttribute,options:WheelSprayOptions={}){
  const {track=1.6,wheelbase=2.6,radius=.42,tireWidth=.3}=options
  if(![track,wheelbase,radius,tireWidth].every(k=>k>0&&Number.isFinite(Math.fround(k))))
    throw RangeError('Invalid wheel dimensions')
  const {grid:layout}=riverLayout({state,foam:state},{...options,upstreamExtension:0,downstreamExtension:0})
  const grid=uniform(layout),body=uniform(new Vector4(track,wheelbase,radius,tireWidth))
  const pose=uniform(new Vector4()),time=uniform(0),cursor=uniform(0),valid=uniform(0)
  const historyBuffer=new StorageBufferAttribute(slots*12,4)
  const write=storage(historyBuffer,'vec4'),read=storage(historyBuffer,'vec4').toReadOnly()
  const water=storage(state,'vec4').toReadOnly()
  const pass=Fn(()=>{
    const i=instanceIndex
    const p=(contact(i,pose,body,grid) as Node<'vec4'>).toVar()
    const c=water.element(uint(p.z)).toVar()
    const j=uint(cursor).mul(uint(4)).add(i).mul(uint(3))
    const prior=uint(cursor).add(uint(slots-1)).mod(uint(slots)).mul(uint(4)).add(i).mul(uint(3))
    const impulse=(history(p,c,pose,i,body.z) as Node<'vec4'>).toVar()
    write.element(j).assign(vec4(p.x,c.x.add(c.w),p.y,time))
    write.element(j.add(uint(1))).assign(impulse)
    write.element(j.add(uint(2))).assign(film(write.element(prior.add(uint(2))),c,impulse.z,pose.w,time,uint(valid)))
  })().compute(4).setName('Four wheel contacts')

  const noise=noiseVolume(),volume=texture3D(noise)
  const high=options.quality!=='medium'&&options.quality!=='low'
  // Keep all four contact histories. Medium emits half as many packets per birth.
  const perWheel=high?drops:drops/2
  const record=instanceIndex.div(uint(perWheel))
  const id=record.mul(uint(drops)).add(instanceIndex.mod(uint(perWheel)))
  const j=record.mul(uint(3))
  const sample=launch({id,h:read.element(j),v:read.element(j.add(uint(1))),
    film:read.element(j.add(uint(2))),body,eye:cameraPosition,t:time}) as Node<'mat3'>
  const particles=sprayParticles(slots*4*perWheel,sample,volume,vec3(pose.x,0,pose.y),1/165,
    high?id.mod(uint(8)).equal(uint(7)).and(id.mod(uint(32)).lessThan(uint(24))):undefined)
  particles.name='Tire spray'
  const cloud=sprayCloud(scene,particles,high,options.lighting,vec3(-.52,.56,-.65).normalize(),vec3(.58,.54,.46),true)
  const layers=[cloud.mesh,particles]
  visible(false)
  let owner:WebGPURenderer|undefined,disposed=false,enabled=false,previous=-1
  let x=0,z=0
  function visible(flag:boolean){for(const mesh of layers)mesh.visible=flag}
  return {
    mesh:cloud.mesh,particles,objects:layers,
    get time(){return time.value},
    update(_renderer:WebGPURenderer,t:number,{vehicle,enabled:show=true}:{vehicle:WheelPose;enabled?:boolean}){
      if(disposed)throw Error('Wheel spray disposed')
      const {x:px,z:pz,heading,speed}=vehicle
      if(t<0||![t,px,pz,heading,speed].every(v=>Number.isFinite(v)&&Number.isFinite(Math.fround(v))))
        throw RangeError('Invalid wheel pose or time')
      const gap=t-previous
      if(!show||t<time.value||gap>.12||Math.hypot(px-x,pz-z)>.6+Math.max(0,gap)*15){
        valid.value=0
        previous=-1
        visible(false)
      }
      time.value=t
      pose.value.set(px,pz,heading,speed)
      enabled=show
    },
    prepare(renderer:WebGPURenderer,_camera:Camera){
      if(disposed)throw Error('Wheel spray disposed')
      if(!enabled)return
      if(!renderer.hasInitialized())throw Error('Initialize renderer before preparing wheel spray')
      if(owner&&owner!==renderer)throw Error('Wheel spray belongs to another renderer')
      if(time.value-previous<1/80-1e-8)return
      owner=renderer
      cursor.value=valid.value?(cursor.value+1)%slots:0
      renderer.compute(pass)
      valid.value=Math.min(slots,valid.value+1)
      // The ring fills from slot zero after a reset. Keep launch IDs
      // unchanged and omit the unwritten suffix from the draw.
      particles.geometry.instanceCount=valid.value*4*perWheel
      previous=time.value
      x=pose.value.x
      z=pose.value.y
      visible(true)
    },
    dispose(){
      if(disposed)return
      disposed=true
      cloud.dispose()
      pass.dispose()
      noise.dispose()
      historyBuffer.dispose()
    },
  }
}
