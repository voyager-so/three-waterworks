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
  let lateral=x*cfg.z+age*min(1.,cfg.z*.2)*(.39*launch+.19*crossFlow+.18*edge*sign(x));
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
  let fall=smoothstep(.055,.8,q.y);
  let edge=smoothstep(.40,.51,abs(x));
  let uv=vec2f(x*cfg.z,time-age);
  // Mask all layers with the same low-frequency channels. Fine
  // perforations and spray vary by layer, preserving depth in the gaps.
  let shear=vec2f(dropNoise(uv*vec2f(1.7,4.3)),dropNoise(uv*vec2f(3.7,6.)))-.5;
  let r=uv+vec2f(.17,.058)*shear;
  let pulse=dropNoise(r*vec2f(1.26,3.7));
  let band=dropNoise(vec2f(x*12.7+.21*shear.x,1.82));
  let channels=.34*w+.21*band+.45*pulse;
  let st=r+layer*1.93;
  let folds=dropNoise(st*vec2f(4.,23.));
  let current=dropNoise(st*vec2f(15.,87.)+.42*folds);
  let lace=dropNoise(st*vec2f(38.,247.)+.54*current);
  let size=length(fwidth(r));
  let droplets=mix(dropNoise(st*vec2f(94.,530.)+.6*lace),.5,smoothstep(.009,.05,size));
  let bubbles=.33*folds+.27*current+.25*lace+.15*droplets;
  let eddy=smoothstep(.25,.78,bubbles);
  let density=channels+.36*(bubbles-.5)+.13*(current-.5)-.22*edge;
  let gaps=.28+.14*fall+.04*layer-.21*(flow-1.);
  let veil=smoothstep(gaps-.055,gaps+.069,density);
  let rim=1.-smoothstep(.476,.5,abs(x)+.024*(lace-.5));
  let coverage=mix(saturate(.8*flow+.24),veil,smoothstep(.04,.40,q.y));
  let opacity=(.73+.14*flow-.09*layer)*coverage*rim;
  let foam=smoothstep(.32,.74,.265*fall+.18*edge+.49*bubbles+.24*(1.-channels)-.035*layer);
  let view=normalize(eye-p);
  let normal=normalize(vec3f((current-.5)*.95,max(.0,cfg.w)+.01+1.7*(folds-.5),9.81*age+.6*(lace-.5)));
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
  let shadow=smoothstep(.23,.79,channels+.36*shear.x+.13*layer);
  let body=mix(deep,jade,.13+.67*shadow);
  let gloss=mix(body,sky,.51*fresnel)+key*sparkle;
  let cap=mix(vec3f(.16,.39,.43),vec3f(1.55,1.79,1.84),.52*eddy+.31*shadow+.17*lace);
  let shade=.19+.68*smoothstep(.26,.76,.27*pulse+.38*folds+.35*current);
  let c=mix(gloss,cap*(.3+.7*key),saturate(foam*amount))*(.54+.48*bubbles+.22*(lace-.5)+layer*.09)*shade;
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
    deep:live?.deep??vec3(.005,.145,.173),jade:live?.scatter??vec3(.075,.58,.53),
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
function strands(controls:Controls,count:number){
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
    let a=fract(time/(flight*1.15)+r.y)*1.15;
    let age=flight*a;
    let w=discharge(r.x,time-age);
    let lateral=(r.z-.5)*.85;
    let speed=cfg.w*(1.+.27*(w-.5)+.34*(r.w-.32));
    let lift=r.z-.45;
    let center=vec3f(r.x*cfg.z+age*lateral,cfg.x+age*(lift-4.905*age),cfg.y+speed*age);
    let velocity=vec3f(lateral,lift-9.81*age,speed);
    let v=vec2f(dot(cam[0].xyz,velocity),dot(cam[1].xyz,velocity));
    let dir=v/max(.001,length(v));
    let scale=.005+.041*r.z*r.z;
    let stretch=min(5.,length(v)*(.17+.24*r.w));
    let q=(p.xy+dir*dot(dir,p.xy)*stretch)*scale;
    let position=center+cam[0].xyz*q.x+cam[1].xyz*q.y;
    let alpha=smoothstep(.025,.29,a)*(1.-smoothstep(1.,1.1,a))*saturate(.8*flow+.14-r.y*.44);
    return vec4f(position,alpha*(.23+.77*smoothstep(.28,.63,w)));
  }`,[field])
  const point=parcel({...controls,p:positionGeometry,r:attribute('fallSeed','vec4'),cam:cameraWorldMatrix}) as Node<'vec4'>
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  material.positionNode=point.xyz
  material.color.setRGB(.73,1.03,1.14)
  material.opacityNode=varying(point.w).mul(uv().sub(.5).length().mul(2).oneMinus().max(0).pow(1.36))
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
  const drops=strands(controls,config.quality==='low'?4608:11520)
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
