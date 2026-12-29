import {
  DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  MeshBasicNodeMaterial, PlaneGeometry, Vector4, type Node, type WebGPURenderer, type Scene,
} from 'three/webgpu'
import {
  attribute, instanceIndex, cameraPosition, cameraWorldMatrix, positionGeometry, positionWorld,
  float, uniform, uv, varying, vec3, wgslFn,
} from 'three/tsl'
import { cascadeConfig, type CascadeSettings } from './cascade-config.js'

import { bindLighting, environment, lightSpray } from './lighting.js'
import { bins, hz, launchStream, type LaunchStream } from './cascade-launch.js'
import { field } from './cascade-field.js'

// Both the core and the strips shed from its edges start on the same
// surface. Coordinates follow material across the lip, then free fall.
const fall=wgslFn(`fn fallPoint(x:f32,age:f32,cfg:vec4f,v:vec4f,lip:vec4f)->vec4f{
  let p=vec3f(x,cfg.x+lip.x,cfg.y)+v.xyz*age-vec3f(0.,4.905*age*age,0.);
  let span=length(vec2f(1.+lip.z*age,lip.w*age));
  let speed=length(v.xyz-vec3f(0.,9.81*age,0.));
  let stretch=max(.45,span)*max(1.,speed/max(.65,cfg.w));
  return vec4f(p,v.w/stretch);
}`)

const inputs='q:vec2f,p:vec3f,eye:vec3f,cfg:vec4f,time:f32,water:vec3f'
const surface=`
  let age=q.y*sqrt(2.*cfg.x/9.81);
  let born=time-age;
  let x=q.x;
  let fall=smoothstep(.13,.94,q.y);
  let edge=smoothstep(.425,.51,abs(x));
  let uv=vec2f(x*cfg.z,born);
  let shear=vec2f(dropNoise(uv*vec2f(1.7,4.3)),dropNoise(uv*vec2f(3.7,6.)))-.5;
  let st=uv+vec2f(.17,.047)*shear;
  let pulse=saturate(.14+.42*water.x);
  let plume=dropNoise(st*vec2f(3.1,12.3)+.76*shear);
  let folds=dropNoise(st*vec2f(7.7,23.)+.68*plume);
  let current=dropNoise(st*vec2f(16.,68.)+.63*folds);
  let lace=dropNoise(st*vec2f(42.,172.)+.54*current);
  let size=length(fwidth(st));
  let droplets=mix(dropNoise(st*vec2f(94.,430.)+.6*lace),.5,smoothstep(.009,.05,size));
  let bubbles=.29*folds+.28*current+.26*lace+.17*droplets;
  let thread=dropNoise(st*vec2f(29.,59.)+vec2f(.72,.34)*current+.59*plume);
  let pocket=.49*plume+.32*folds+.19*current;
  let channels=.57*pulse+.43*pocket;
  let film=4.8*water.z;
  let density=.315*min(1.3,film)+.29*pulse+.75*(bubbles-.5)+.36*(thread-.5)+.44*(pocket-.5)-.2*edge;
  // A thin film still transmits light between surges. Let the sheet
  // perforate progressively as neighbouring trajectories pull apart.
  let veil=smoothstep(-.18+.29*fall,.48+.32*fall,density);
  let torn=smoothstep(.16,.89,q.y);
  let coverage=mix(1.,veil,torn);
  let fringe=smoothstep(.415,.496,abs(x)+.057*(thread-.5)+.037*(pocket-.5));
  let rim=1.-fringe*smoothstep(.06,.44,q.y);
  let transmittance=exp(-film*1.26-.33*fall-1.23*(1.-torn));
  let opacity=(1.-.21*fall)*rim*coverage*(1.-transmittance)*smoothstep(0.,.046,water.x)
    *mix(.24,1.,smoothstep(.0,1.21,p.y));
  let air=.63*fall+.24*water.y+.19*edge+.84*(bubbles-.5)+.27*shear.x+.15*(1.-pulse);
  let foam=smoothstep(.21,.76,air);
  let view=normalize(eye-p);
  let outward=normalize(vec3f(0.,cfg.w+.01,9.81*age));
  let tangent=vec3f(0.,-outward.z,outward.y);
  let normal=normalize(outward+tangent*(.43*(folds-.5)+.26*(lace-.5))+
    vec3f(.76*(current-.5)+.53*(thread-.5),0.,0.));
  let ray=reflect(-view,normal);`
const reflected=wgslFn(`fn fallRay(${inputs})->vec3f{
  ${surface}
  return ray;
}`,[field])
const fragment=wgslFn(`fn fallColor(${inputs},sun:vec3f,key:vec3f,deep:vec3f,jade:vec3f,
    sky:vec3f,amount:f32,widthExtra:f32)->vec4f{
  ${surface}
  let fresnel=pow(1.-saturate(abs(dot(view,normal))),4.);
  let sparkle=pow(saturate(dot(ray,sun)),85./(1.+42.*widthExtra*widthExtra))*2.8;
  // A recessed rope sees less sky. Thin edges transmit the backlight.
  let recess=saturate(.52+.74*shear.x+.51*(pulse-.5)+.61*(plume-.5));
  let optical=exp(-film*(.18+.37*(1.-recess)));
  let back=pow(saturate(dot(-view,sun)),3.);
  let caustic=smoothstep(.33,.77,.38*folds+.37*channels+.25*current);
  let body=mix(deep,jade,optical*(.29+.58*caustic))*(.52+.89*caustic);
  let glass=mix(vec3f(.014,.108,.105),vec3f(.071,.391,.325),caustic);
  let gloss=mix(mix(glass,body,.24+.76*fall),sky,.034+.63*fresnel)+key*sparkle;
  let face=saturate(.37+.65*dot(normal,sun)+.47*shear.x+.31*(pocket-.5));
  let fill=mix(vec3f(.138,.24,.31),vec3f(.65,.76,.83),recess);
  let scatter=key*(.19*optical+.36*back+.63*face)*(.37+.63*recess);
  let relief=clamp(.74+1.17*(bubbles-.5)+.36*(lace-.5)+.23*(droplets-.5),.4,1.52);
  let bodyLight=.39+.73*smoothstep(.21,.93,.4*pulse+.6*pocket);
  let c=mix(gloss,(fill+scatter)*relief*bodyLight,saturate(foam*amount));
  if(q.y>.18){return vec4f(c,opacity);}
  let blend=smoothstep(0.,.18,q.y);
  return mix(vec4f(lipColor(x*cfg.z,born,water.y,amount,.3+.7*key),smoothstep(0.,.046,water.x)),vec4f(c,opacity),blend);
}`,[field])

type Controls=ReturnType<typeof constants>

function constants(config:CascadeSettings) {
  const {height,lipZ,width,speed,discharge}=config
  return {cfg:uniform(new Vector4(height,lipZ,width,speed)),time:uniform(0),flow:uniform(discharge)}
}

function curtain(controls:Controls,stream:LaunchStream,{lighting,quality}:CascadeSettings){
  const live=bindLighting(lighting),sky=environment(lighting)
  const geometry=new PlaneGeometry(1,1.12,bins-1,quality==='low'?54:108).translate(0,.56,0)
  const material=new MeshBasicNodeMaterial({transparent:true,side:DoubleSide,depthWrite:true,alphaTest:.023})
  material.forceSinglePass=true
  const {cfg,time}=controls
  const q=positionGeometry.xy
  const age=q.y.mul(Math.sqrt(2*cfg.value.x/9.81))
  const bin=q.x.add(.5).mul(bins-1).round()
  const {velocity:v,surface:lip}=stream.sample(time.sub(age).mul(hz),bin)
  const point=fall({x:q.x.mul(cfg.z),age,cfg,v,lip}) as Node<'vec4'>
  material.positionNode=point.xyz
  const pixel={cfg,time,q:varying(q),water:varying(vec3(v.w,lip.y,point.w)),p:positionWorld,eye:cameraPosition}
  const color=fragment({...pixel,sun:live?.sun??vec3(-.6,.64,-.48).normalize(),key:live?.key??vec3(1),
    deep:live?.deep??vec3(.005,.059,.061),jade:live?.scatter??vec3(.038,.226,.19),
    sky:sky?sky(reflected(pixel) as Node<'vec3'>):vec3(.48,.76,.97),
    amount:live?.foam??float(1),widthExtra:live?.roughness??float(0)}) as Node<'vec4'>
  material.colorNode=color.rgb
  material.opacityNode=color.w
  const mesh=new Mesh(geometry,material)
  mesh.frustumCulled=false
  // Let the aerated pool cover the submerged ends of the sheet.
  mesh.renderOrder=-980
  mesh.name='Cascade sheet'
  return mesh
}

/** Billboards aligned to the instantaneous ballistic velocity. Velocity and
 * spread differ across the plume, so the jet breaks up into detached ropes. */
const clump=wgslFn(`fn cascadePacket(q:vec2f,r:vec4f,t:f32)->f32{
  let st=q*vec2f(4.7,6.)+vec2f(r.x*69.,r.w*31.+t*.47);
  let fold=dropNoise(st);
  let edge=dropNoise(st*3.8+fold);
  let d=length((q*2.-1.)*vec2f(1.+r.z*(.54-q.y),1.));
  return (1.-smoothstep(.22,1.,d))*smoothstep(.14,.74,.69*fold+.48*edge-.27*d);
}`,[field])

function strands(controls:Controls,stream:LaunchStream,count:number,high:boolean){
  const geo=new InstancedBufferGeometry()
  const plane=new PlaneGeometry()
  geo.setIndex(plane.index)
  geo.setAttribute('position',plane.attributes.position)
  geo.setAttribute('uv',plane.attributes.uv)
  const randoms=new InstancedBufferAttribute(new Float32Array(count*4),4)
  let state=783472
  const rand=()=> (state=Math.imul(1664525,state)+1013904223>>>0)/4294967296
  for(let i=0;i<count;i++)randoms.setXYZW(i,rand()-.5,rand(),rand(),rand())
  geo.setAttribute('fallSeed',randoms)
  geo.instanceCount=count
  const parcel=wgslFn(`fn parcel(p:vec3f,r:vec4f,cfg:vec4f,age:f32,tick:f32,v:vec4f,lip:vec4f,cam:mat4x4f)->vec4f{
    let a=age/sqrt(2.*cfg.x/9.81);
    let j=dropHash(vec2f(tick,r.z*74.))-.5;
    let edge=smoothstep(.36,.5,abs(r.x));
    let strain=length(vec2f(1.+lip.z*age,lip.w*age));
    let tear=saturate(.18+edge+.79*abs(strain-1.)+.49*max(0.,1.-v.w)+.38*lip.y);
    let packet=smoothstep(.72,.98,r.z);
    let spread=(.57+.69*tear)*(1.-.58*packet);
    let drift=vec3f(j*1.52+.32*sign(r.x)*edge,(r.w-.5)*.71,(.26+1.34*r.y+.27*j))*spread;
    let origin=vec3f(r.x*cfg.z,cfg.x+lip.x,cfg.y);
    let center=origin+(v.xyz+drift)*age-vec3f(0.,4.905*age*age,0.);
    let visibility=tear*smoothstep(.035,.32,a)*(1.-smoothstep(1.,1.13,a))*smoothstep(0.,.34,v.w);
    if(visibility<.01||center.y<-.32){return vec4f(center,0.);}
    let velocity=v.xyz+drift-vec3f(0.,9.81*age,0.);
    let screen=vec2f(dot(cam[0].xyz,velocity),dot(cam[1].xyz,velocity));
    let dir=screen/max(.001,length(screen));
    let radius=.013+.027*r.z+packet*(.046+.14*a);
    let across=vec2f(-dir.y,dir.x);
    let q=across*p.x+dir*p.y*(1.+min(4.3,length(screen)*(.22+.16*r.w)));
    let offset=(cam[0].xyz*q.x+cam[1].xyz*q.y)*radius;
    return vec4f(center+offset,visibility*(1.5-1.15*packet));
  }`,[field])
  const seed=attribute('fallSeed','vec4')
  const span=Math.ceil(1.15*hz*Math.sqrt(2*controls.cfg.value.x/9.81))
  const clock=controls.time.mul(hz)
  const slot=instanceIndex.toFloat().mod(span)
  const tick=clock.sub(slot).div(span).floor().mul(span).add(slot)
  const {velocity:v,surface:lip}=stream.sample(tick,seed.x.add(.5).mul(bins-1).round())
  const point=parcel({p:positionGeometry,r:seed,cfg:controls.cfg,age:clock.sub(tick).div(hz),tick,v,lip,cam:cameraWorldMatrix}) as Node<'vec4'>
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  material.positionNode=point.xyz
  material.color.setRGB(.73,1.03,1.14)
  const shape=high?clump({q:uv(),r:attribute('fallSeed','vec4'),t:controls.time}) as Node<'float'>
    :uv().sub(.5).length().mul(2).oneMinus().max(0).pow(1.36)
  material.opacityNode=varying(point.w).mul(shape)
  const mesh=new Mesh(geo,material)
  mesh.name='Airborne cascade filaments'
  mesh.frustumCulled=false
  mesh.renderOrder=3
  return mesh
}

/** Animated fall in meters. The ledge is parallel to X, +Z is downstream. */
export function createCascadeSheet(scene:Scene,options:Partial<CascadeSettings>={}){
  const config=cascadeConfig(options)
  const controls=constants(config)
  const stream=launchStream(config)
  const drops=strands(controls,stream,config.quality==='low'?4096:11264,config.quality!=='low')
  lightSpray(drops.material,config.lighting)
  const objects=[curtain(controls,stream,config),drops]
  scene.add(...objects)
  let disposed=false
  return {
    mesh:objects[0],stream,
    update(_renderer:WebGPURenderer,t:number,{discharge:flow=controls.flow.value}:{discharge?:number}={}){
      if(disposed)throw new Error('Cascade sheet has been disposed')
      if(!Number.isFinite(t)||!Number.isFinite(flow)||flow<.25||flow>1.5)throw new RangeError('Invalid cascade controls')
      stream.update(t,flow)
      controls.time.value=t
      controls.flow.value=flow
    },
    dispose(){
      if(disposed)return
      disposed=true
      stream.dispose()
      for(const obj of objects){
        obj.removeFromParent()
        obj.geometry.dispose()
        obj.material.dispose()
      }
    }
  }
}
