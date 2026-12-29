import {
  DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  MeshBasicNodeMaterial, PlaneGeometry, Vector4, type Node, type WebGPURenderer, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraPosition, cameraWorldMatrix, positionGeometry, positionWorld,
  float, uniform, uv, varying, vec3, wgslFn,
} from 'three/tsl'
import { cascadeConfig, type CascadeSettings } from './cascade-config.js'

import { bindLighting, environment, lightSpray } from './lighting.js'
import { field } from './cascade-field.js'

// Sheet coordinates: x across the channel, y normalized travel time.
// The launch velocity is assigned at birth, making the variation advect
// down the fall with the gravity-driven velocity instead of scrolling UVs.
const fall=wgslFn(`fn fallPoint(q:vec2f, cfg:vec4f, time:f32, flow:f32, layer:f32)->vec3f{
  let height=cfg.x;
  let speed=cfg.w;
  let age=q.y*sqrt(2.*height/9.81);
  let born=time-age;
  let x=q.x;
  let w=discharge(x,born);
  // Adjacent parcels share a launch direction. Different initial
  // vertical velocities stretch the leading edge and fold the tail.
  let lane=vec2f(x*cfg.z,born);
  let launch=dropNoise(lane*vec2f(.98,2.25)+.37*layer)-.5;
  let crossFlow=dropNoise(lane*vec2f(2.3,3.4)+.43*layer)-.5;
  let edge=smoothstep(.34,.5,abs(x));
  let lateral=x*cfg.z+age*min(1.,cfg.z*.2)*(.47*launch+.26*crossFlow+.21*edge*sign(x));
  let thickness=lipHeight(x,born,flow,layer);
  let speedZ=speed*(1.+(w-.5)*.31+launch*.14+layer*.052-edge*.09);
  let lift=(launch*.94+crossFlow*.46)*min(1.,sqrt(height)*.5);
  let y=height+age*(lift-4.905*age)+thickness*(1.-smoothstep(0.,.65,q.y));
  let z=cfg.y+age*speedZ+thickness*smoothstep(0.,.25,q.y);
  return vec3f(lateral,y,z);
}`,[field])

const inputs='q:vec2f,p:vec3f,eye:vec3f,cfg:vec4f,time:f32,flow:f32,layer:f32'
const surface=`
  let age=q.y*sqrt(2.*cfg.x/9.81);
  let born=time-age;
  let x=q.x;
  let w=discharge(x,born);
  // Stretch along the centreline reduces coherent sheet thickness.
  let stretch=length(vec2f(cfg.w,9.81*age))/max(.45,cfg.w);
  let fall=smoothstep(.2,.91,q.y);
  let edge=smoothstep(.40,.51,abs(x));
  let uv=vec2f(x*cfg.z,time-age);
  // Mask all layers with the same low-frequency channels. Fine
  // perforations and spray vary by layer, preserving depth in the gaps.
  let shear=vec2f(dropNoise(uv*vec2f(1.7,4.3)),dropNoise(uv*vec2f(3.7,6.)))-.5;
  let r=uv+vec2f(.17,.058)*shear;
  let pulse=dropNoise(r*vec2f(1.26,3.7));
  let band=dropNoise(vec2f(x*12.7+.21*shear.x,1.82));
  let channel=dropNoise(vec2f(x*7.3+.09*shear.x,born*.43));
  let channels=.29*w+.19*band+.37*pulse+.15*channel;
  let st=r+layer*1.93;
  let plume=dropNoise(st*vec2f(3.1,15.3)+.76*shear);
  let folds=dropNoise(st*vec2f(5.7,24.)+.78*plume);
  let current=dropNoise(st*vec2f(16.,88.)+.69*folds);
  let lace=dropNoise(st*vec2f(38.,247.)+.54*current);
  let size=length(fwidth(r));
  let droplets=mix(dropNoise(st*vec2f(94.,530.)+.6*lace),.5,smoothstep(.009,.05,size));
  let bubbles=.33*folds+.27*current+.25*lace+.15*droplets;
  let thread=dropNoise(st*vec2f(29.,68.)+vec2f(.72,.34)*current+.59*plume);
  let pocket=.49*plume+.32*folds+.19*current;
  let density=channels+.43*(bubbles-.5)+.21*(thread-.5)+.28*(pocket-.5)-.22*edge;
  let gaps=.28+.19*fall+.052*layer-.19*(flow-1.);
  let veil=smoothstep(gaps-.056,gaps+.071,density);
  let rim=1.-smoothstep(.473,.5,abs(x)+.024*(lace-.5));
  let coverage=mix(saturate(.8*flow+.24),veil,smoothstep(.07,.49,q.y));
  let film=3.2*max(.25,flow)*(.56+channels-.21*layer)/max(1.,stretch);
  let opacity=(1.-exp(-film-.37*fall))*coverage*rim;
  // Air gets in first on both edges and through the thinner lanes.
  let tear=.31*edge+.51*(1.-channels)+.25*(thread-.5);
  let air=.56*fall+tear+.65*(bubbles-.5)+.31*shear.x+.12*(1.-pocket)-.05;
  let foam=smoothstep(.32,.78,air);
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
  let recess=saturate(.54+.28*layer+.64*shear.x+.65*(pulse-.5));
  let optical=exp(-film*(.18+.37*(1.-recess)));
  let back=pow(saturate(dot(-view,sun)),3.);
  let caustic=smoothstep(.33,.77,.38*folds+.37*channels+.25*current);
  let body=mix(deep,jade,optical*(.29+.58*caustic))*(.52+.89*caustic);
  let gloss=mix(body,sky,.043+.81*fresnel)+key*sparkle;
  let fill=mix(vec3f(.12,.18,.2),vec3f(.72,.83,.88),recess);
  let scatter=key*(.27*optical+.39*back+.24*max(0.,dot(normal,sun)));
  let relief=clamp(.71+1.21*(bubbles-.5)+.29*(lace-.5)+.21*(droplets-.5),.4,1.5);
  let bodyLight=.42+.69*smoothstep(.27,.84,.49*pulse+.51*pocket+.084*layer);
  let c=mix(gloss,(fill+scatter)*relief*bodyLight,saturate(foam*amount));
  if(layer<.5||q.y>.18){return vec4f(c,opacity);}
  let blend=smoothstep(0.,.18,q.y);
  return mix(vec4f(lipColor(x*cfg.z,born,flow,amount,.3+.7*key),1.),vec4f(c,opacity),blend);
}`,[field])

type Controls=ReturnType<typeof constants>

function constants(config:CascadeSettings) {
  const {height,lipZ,width,speed,discharge}=config
  return {cfg:uniform(new Vector4(height,lipZ,width,speed)),time:uniform(0),flow:uniform(discharge)}
}

function curtain(controls:Controls, layer:number,{lighting,quality}:CascadeSettings){
  const live=bindLighting(lighting),sky=environment(lighting)
  const geometry=new PlaneGeometry(1,1.12,quality==='low'?96:180,quality==='low'?48:84).translate(0,.56,0)
  const material=new MeshBasicNodeMaterial({transparent:true,side:DoubleSide,depthWrite:false})
  material.forceSinglePass=true
  const args={...controls,layer:uniform(layer)}
  material.positionNode=fall({...args,q:positionGeometry.xy}) as Node<'vec3'>
  const pixel={...args,q:varying(positionGeometry.xy),p:positionWorld,eye:cameraPosition}
  const color=fragment({...pixel,sun:live?.sun??vec3(-.6,.64,-.48).normalize(),key:live?.key??vec3(1),
    deep:live?.deep??vec3(.005,.059,.061),jade:live?.scatter??vec3(.038,.226,.19),
    sky:sky?sky(reflected(pixel) as Node<'vec3'>):vec3(.48,.76,.97),
    amount:live?.foam??float(1),widthExtra:live?.roughness??float(0)}) as Node<'vec4'>
  material.colorNode=color.rgb
  material.opacityNode=color.w
  const mesh=new Mesh(geometry,material)
  mesh.frustumCulled=false
  mesh.renderOrder=layer+1
  mesh.name='Cascade sheet '+layer
  return mesh
}

/** Billboards aligned to the instantaneous ballistic velocity. Velocity and
 * spread differ across the plume, so the jet breaks up into detached ropes. */
const clump=wgslFn(`fn cascadePacket(q:vec2f,r:vec4f,t:f32)->f32{
  let st=q*3.7+vec2f(r.x*69.,r.w*31.+t*.47);
  let fold=dropNoise(st);
  let edge=dropNoise(st*3.8+fold);
  let d=length(q*2.-1.);
  return (1.-smoothstep(.22,1.,d))*smoothstep(.14,.74,.69*fold+.48*edge-.27*d);
}`,[field])

function strands(controls:Controls,count:number,high:boolean){
  const geo=new InstancedBufferGeometry()
  const plane=new PlaneGeometry()
  geo.setIndex(plane.index)
  geo.setAttribute('position',plane.attributes.position)
  geo.setAttribute('uv',plane.attributes.uv)
  const randoms=new InstancedBufferAttribute(new Float32Array(count*4),4)
  let seed=783472
  const rand=()=> (seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296
  for(let i=0;i<count;i++)randoms.setXYZW(i,rand()-.5,rand(),rand(),rand())
  geo.setAttribute('fallSeed',randoms)
  geo.instanceCount=count
  const parcel=wgslFn(`fn parcel(p:vec3f,r:vec4f,cfg:vec4f,time:f32,flow:f32,cam:mat4x4f)->vec4f{
    let flight=sqrt(2.*cfg.x/9.81);
    let cycle=time/(flight*1.15)+r.y;
    let a=fract(cycle)*1.15;
    let jitter=dropHash(vec2f(r.x,floor(cycle)))-.5;
    let age=flight*a;
    let w=discharge(r.x,time-age);
    let lateral=(r.z-.5)*.85+.37*jitter;
    let speed=cfg.w*(1.+.27*(w-.5)+.42*(r.w-.31)+.18*jitter);
    let lift=r.z-.45;
    let center=vec3f(r.x*cfg.z+age*lateral,cfg.x+age*(lift-4.905*age),cfg.y+speed*age);
    let velocity=vec3f(lateral,lift-9.81*age,speed);
    let v=vec2f(dot(cam[0].xyz,velocity),dot(cam[1].xyz,velocity));
    let dir=v/max(.001,length(v));
    // A few large packets separate from the sheet among fine filaments.
    let packet=smoothstep(.91,1.,r.z);
    let scale=.006+.043*r.z*r.z+packet*(.028+.116*a);
    let stretch=min(5.,length(v)*(.14+.22*r.w)*(1.-.78*packet));
    let q=(p.xy+dir*dot(dir,p.xy)*stretch)*scale;
    let position=center+cam[0].xyz*q.x+cam[1].xyz*q.y;
    let alpha=smoothstep(.025,.29,a)*(1.-smoothstep(1.,1.1,a))*saturate(.8*flow+.14-r.y*.44);
    return vec4f(position,alpha*(.15+.81*smoothstep(.33,.67,w))*(1.-.43*packet));
  }`,[field])
  const point=parcel({...controls,p:positionGeometry,r:attribute('fallSeed','vec4'),cam:cameraWorldMatrix}) as Node<'vec4'>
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
  const drops=strands(controls,config.quality==='low'?4608:11520,config.quality!=='low')
  lightSpray(drops.material,config.lighting)
  const objects=[...[-1,0,1].map(layer=>curtain(controls,layer,config)),drops]
  scene.add(...objects)
  let disposed=false
  return {
    mesh:objects[1],
    update(_renderer:WebGPURenderer,t:number,{discharge:flow=controls.flow.value}:{discharge?:number}={}){
      if(disposed)throw new Error('Cascade sheet has been disposed')
      if(!Number.isFinite(t)||!Number.isFinite(flow)||flow<.25||flow>1.5)throw new RangeError('Invalid cascade controls')
      controls.time.value=t
      controls.flow.value=flow
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const obj of objects){
        obj.removeFromParent()
        obj.geometry.dispose()
        obj.material.dispose()
      }
    }
  }
}
