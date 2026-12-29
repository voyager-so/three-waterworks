import {DoubleSide, Mesh, MeshBasicNodeMaterial, PlaneGeometry, type Group, type Node} from 'three/webgpu'
import {cameraPosition, positionGeometry, positionLocal, positionWorld, texture, uniform, uv, wgslFn} from 'three/tsl'
import {frothTexture} from '../src/spectral/froth'
import type {createBluewater} from '../src'

const runup=wgslFn(`fn deckWater(p:vec3f,load:f32,bank:f32,pitch:f32,t:f32)->vec3f{
  // Linear free surface across the list, with a bore running aft
  // and a smaller reflected surge returning from the companionway.
  let banked=clamp(-p.x*bank+.41*(p.z-1.)*pitch,-.21,.21);
  let surge=cos(.74*p.z+3.6*t)+.53*sin(1.3*p.z-.7*p.x-4.1*t);
  let ripple=.014*sin(6.7*p.z+1.2*p.x+11.*t)+.008*cos(11.*p.x-p.z+17.*t);
  let depth=.146*load-.084+sqrt(load)*(.66*banked+.103*surge+ripple);
  return vec3f(p.x,1.93+depth,p.z);
}`)

const froth=wgslFn(`fn spillDeck(st:vec2f,height:f32,p:vec3f,eye:vec3f,key:vec3f,t:f32,load:f32,noise:texture_2d<f32>,smp:sampler)->vec4f{
  let q=st*vec2f(7.4,8.7)+vec2f(-.8,3.6)*t;
  let wake=textureSample(noise,smp,q*.19).xy-.5;
  let swash=textureSample(noise,smp,q*.6+wake*.16);
  let depth=height-1.93+.033*wake.y+.021*(swash.x-.5);
  let edge=1.-smoothstep(.012,.049,depth);
  let rail=smoothstep(.38,.5,abs(st.x-.5));
  let field=swash.x+.52*wake.y+.21*rail+.19*edge;
  let cover=smoothstep(.69,.98,field);
  let v=normalize(eye-p);
  let slope=normalize(vec3f(wake.x*.43,1.,swash.y*.48-.24));
  let sheen=pow(1.-saturate(dot(slope,v)),4.);
  let water=mix(vec3f(.033,.118,.13),vec3f(.34,.49,.6),sheen);
  let air=(vec3f(.49,.62,.71)+key*.48)*(.49+.62*swash.y);
  let opacity=smoothstep(.0,.011,depth)*smoothstep(.018,.22,load)*saturate(.13+.45*depth+.39*sheen+.65*cover);
  return vec4f(mix(water,air,cover),opacity);
}`)

// The open waist lies one deck below both castles. The sea is clipped
// below it, so even when buried only the trapped water runs across it.
export function greenWater(root:Group,sea:ReturnType<typeof createBluewater>){
  const map=frothTexture(),noise=texture(map)
  const time=uniform(0),load=uniform(0),bank=uniform(0),pitch=uniform(0)
  const material=new MeshBasicNodeMaterial({side:DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true})
  const geo=new PlaneGeometry(7.42,8.7,42,64).rotateX(-Math.PI/2).translate(0,0,1.4)
  material.positionNode=runup(positionGeometry,load,bank,pitch,time) as Node<'vec3'>
  const color=froth(uv(),positionLocal.y,positionWorld,cameraPosition,sea.sky.sunColor,time,load,noise,noise) as Node<'vec4'>
  material.colorNode=color.rgb
  material.opacityNode=color.w
  const mesh=new Mesh(geo,material)
  root.add(mesh)
  return {
    update(t:number,reservoir:number){
      mesh.visible=reservoir>.015
      load.value=reservoir
      bank.value=root.rotation.z
      pitch.value=root.rotation.x
      time.value=t
    },
    dispose(){mesh.removeFromParent();geo.dispose();map.dispose();material.dispose()},
  }
}
