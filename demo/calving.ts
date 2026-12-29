import {
  InstancedBufferAttribute,InstancedBufferGeometry,Mesh,MeshBasicNodeMaterial,PlaneGeometry,
  type Node,type Scene,
} from 'three/webgpu'
import {
  attribute,cameraWorldMatrix,positionGeometry,positionWorld,uniform,uv,varying,vec3,wgslFn,
} from 'three/tsl'

export const impactTime=12.6

// A single failure. Pivot at the toe, then let the raft heave about a
// submerged equilibrium. Keep the first splash and settling phase continuous.
const topple=wgslFn(`fn calve(p:vec3f,t:f32)->vec3f{
  let age=max(0.,t);
  let u=saturate(1.+t/1.89);
  let angle=1.38*u*u+.32*(1.-exp(-4.*age))+.19*sin(2.63*age)*exp(-.54*age);
  let toe=vec2f(-.8,-39.8);
  let q=p.yz-toe;
  let turn=cos(angle)*q+sin(angle)*vec2f(-q.y,q.x);
  let drift=vec2f(-1.23*(1.-exp(-age*3.))-.86*sin(age*4.)*exp(-age*.73),1.7*(1.-exp(-age*.52)));
  return vec3f(p.x,turn+toe+drift);
}`)

const plume=wgslFn(`fn icePlume(q:vec2f,seed:vec4f,t:f32,cam:mat4x4f)->vec4f{
  let gap=seed.x-.47;
  let core=exp(-21.*gap*gap);
  let age=max(0.,t+.28-.79*seed.w-.38*abs(gap));
  let life=1.36+seed.z*2.86;
  let lift=4.+4.27*seed.z+4.91*core;
  let d=age*(.42+seed.y*2.36);
  let y=age*(lift-4.9*age);
  let fog=seed.y>.33;
  let height=select(y,age*lift*(.27+.86*seed.w)*exp(-.81*age),fog);
  let x=3.3+gap*(7.+1.35*d)+d*sin(seed.y*42.)-.93*age;
  let p=vec3f(x,height,-35.3+1.03*cos(seed.z*42.)+d);
  let size=select(.07+.12*seed.z,.53+age*(.51+seed.z*1.11),fog);
  let opacity=smoothstep(0.,.16,age)*(1.-smoothstep(.22*life,life,age))*select(.79,.092,fog);
  return vec4f(p+size*(cam[0].xyz*q.x+cam[1].xyz*q.y),opacity);
}`)

// A long impulse with a trailing trough enters the pack from outside
// the interaction grid. Match the CPU buoyancy and the drawn wave.
export function surgeHeight(x:number,z:number,age:number){
  if(age<=0||age>=12)return 0
  const d=Math.hypot(x-3.3,z+35.3)-5.12*age
  if(Math.abs(d)>10)return 0
  return .96*Math.min(1,age*2)*Math.min(1,12-age)*Math.exp(-.32*age-.132*d*d)*Math.cos(d*1.14)
}

const surge=wgslFn(`fn iceSurge(p:vec3f,t:f32)->f32{
  if(t<=0.||t>=12.){return 0.;}
  let d=length(p.xz-vec2f(3.3,-35.3))-5.12*t;
  return .96*saturate(t*2.)*saturate(12.-t)*exp(-.32*t-.132*d*d)*cos(d*1.14);
}`)

export function calving(scene:Scene,block:MeshBasicNodeMaterial,water:MeshBasicNodeMaterial){
  const time=uniform(-impactTime)
  block.positionNode=topple(positionGeometry,time) as Node<'vec3'>
  const p=water.positionNode as Node<'vec3'>
  water.positionNode=p.add(vec3(0,surge(p,time) as Node<'float'>,0))
  const front=wgslFn(`fn calvingFoam(p:vec3f,h:f32,t:f32)->f32{
    let a=sin(3.13*p.x+2.46*p.z+sin(p.z*7.43+t))+sin(8.2*p.z+5.2*p.x-1.46*t);
    let streak=.64+.14*a+.13*sin(22.*p.z-3.15*p.x+2.36*a);
    return smoothstep(.064,.51,h*streak);
  }`)
  const white=front(positionWorld,surge(positionWorld,time),time) as Node<'float'>
  water.colorNode=(water.colorNode as Node<'vec3'>).add(vec3(.46,.64,.79).mul(white))
  const base=new PlaneGeometry(),g=new InstancedBufferGeometry()
  g.instanceCount=1152
  g.setIndex(base.index)
  g.setAttribute('position',base.attributes.position)
  g.setAttribute('uv',base.attributes.uv)
  let key=532
  const seed=Float32Array.from({length:g.instanceCount*4},()=>(key=Math.imul(key,1664525)+1013904223>>>0)/4294967296)
  g.setAttribute('plume',new InstancedBufferAttribute(seed,4))
  const m=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const a=attribute('plume','vec4')
  const drop=plume(positionGeometry.xy,a,time,cameraWorldMatrix) as Node<'vec4'>
  m.positionNode=drop.xyz
  m.colorNode=vec3(.79,.93,1.06).mul(a.z.mul(.64).add(.76))
  const r=uv().sub(.5).length().mul(2)
  m.opacityNode=r.oneMinus().max(0).pow(1.48).mul(varying(drop.w))
  const spray=new Mesh(g,m)
  spray.name='Calving spray'
  spray.frustumCulled=false
  spray.visible=false
  spray.renderOrder=6
  scene.add(spray)
  return {
    update(t:number,enabled:boolean){
      time.value=t-impactTime
      spray.visible=enabled&&time.value>-.3&&time.value<4.8
    },
    dispose(){spray.removeFromParent();g.dispose();m.dispose()},
  }
}
