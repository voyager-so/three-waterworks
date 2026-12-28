import {
  DataTexture, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Mesh,
  MeshBasicNodeMaterial, PlaneGeometry, RedFormat, type BufferGeometry, type Node, type Scene,
} from 'three/webgpu'
import {attribute,cameraWorldMatrix,positionGeometry,positionWorld,texture,uniform,uv,varying,wgsl,wgslFn} from 'three/tsl'
import type {createOcean} from '../src'
import {swellWGSL} from '../src/waves'

const size=512,span=256,radius=7
const {cos,sin,PI,hypot}=Math

/** Clip the open cliff mesh to mean tide and keep the nearest intersection
 * per narrow sector. The land behind the cliff never launches spray. */
export function exposedRocks(geometry:BufferGeometry){
  const {position:p,stone}=geometry.attributes
  const sectors=1280
  const depth=new Float32Array(sectors).fill(1e4)
  const x=new Float32Array(2),z=new Float32Array(2)
  for(let i=0;i<p.count;i+=3){
    if(!stone.getX(i))break
    let n=0
    for(let j=0;j<3;j++){
      const a=i+j,b=i+(j+1)%3,y=p.getY(a),other=p.getY(b)
      if((y>0)===(other>0))continue
      const f=y/(y-other)
      x[n]=p.getX(a)*(1-f)+p.getX(b)*f
      z[n]=p.getZ(a)*(1-f)+p.getZ(b)*f
      n++
    }
    if(n!==2)continue
    const taps=Math.ceil(hypot(x[1]-x[0],z[1]-z[0])/.12)
    for(let j=0;j<taps;j++){
      const f=j/taps
      const u=x[0]*(1-f)+x[1]*f,v=z[0]*(1-f)+z[1]*f
      const bin=Math.floor((Math.atan2(v,u)/(2*PI)+1)*sectors)%sectors
      depth[bin]=Math.min(depth[bin],hypot(u,v))
    }
  }
  const coast:number[]=[]
  const pixels=new Uint8Array(size*size)
  for(let i=0;i<sectors;i++){
    const r=depth[i]
    if(r>119)continue
    const angle=(i+.5)*2*PI/sectors
    const x=r*cos(angle),z=r*sin(angle)
    // A narrow whitewater skirt trails the advancing bore. Saturate the
    // distance beyond the full width of any possible run-out.
    const u=(x/span+.5)*size-.5,v=(z/span+.5)*size-.5
    const reach=radius*size/span
    for(let j=Math.ceil(v-reach);j<=v+reach;j++)for(let k=Math.ceil(u-reach);k<=u+reach;k++){
      const d=Math.sqrt((k-u)**2+(j-v)**2)
      const index=j*size+k
      pixels[index]=Math.max(pixels[index],Math.round(255*(1-d/reach)))
    }
    if(i%3===0)coast.push(x,z)
  }
  const map=new DataTexture(pixels,size,size,RedFormat)
  map.magFilter=map.minFilter=LinearFilter
  map.needsUpdate=true
  return {map,coast}
}

// Preserve analytical phases outside the tessellated swell band. Long
// wavelengths still strike the cliffs even where mesh displacement fades.
const surf=wgsl(`
fn inletWave(p:vec2f,t:f32)->f32{
  var swell=vec3f(0.);
  ${swellWGSL('reef')}
  return .87*swell.x;
}
`)
const grain=wgsl(`
fn spumeHash(p:vec2f)->f32{
  var q=fract(p.xyx*vec3f(.132,.145,.1131));
  q+=dot(q,q.zyx+31.1);
  return fract((q.x+q.y)*q.z)-.5;
}
fn spume(p:vec2f)->f32{
  let k=floor(p);
  let q=fract(p);
  let f=q*q*(3.-2.*q);
  return mix(mix(spumeHash(k),spumeHash(k+vec2f(1.,0.)),f.x),
    mix(spumeHash(k+vec2f(0.,1.)),spumeHash(k+1.),f.x),f.y);
}`)

const froth=wgslFn(`fn cliffWash(p:vec3f,rgb:vec3f,t:f32,proximity:f32,amount:f32)->vec3f{
  if(proximity<=.005){return rgb;}
  let d=${radius}.*(1.-proximity);
  let wave=inletWave(p.xz,t-.28);
  let crest=smoothstep(-.12,.26,wave);
  let surge=spume(p.xz*.66+vec2f(.16,-.3)*t);
  let water=p.xz+normalize(p.xz)*sin(.8*t+.56*d)*.68;
  let veins=spume(water*vec2f(1.37,2.28)+surge);
  let dust=spume(water*6.71+.57*veins);
  let width=1.53+2.13*crest+1.77*surge;
  let salt=1.-smoothstep(.0,width+.46,d+.76*veins);
  let rim=1.-smoothstep(.0,.54,abs(d-width+.74*veins));
  let mass=saturate(.83*salt+.33*rim+.49*veins+.34*dust);
  let opacity=mass*(1.-smoothstep(width,width+1.67,d));
  let air=mix(vec3f(.19,.61,.65),vec3f(1.08,1.23,1.22),saturate(mass+.32*crest+.32*dust));
  // The aerated plume disperses farther offshore than visible white foam.
  let apron=(1.-smoothstep(.3,6.85,d+.44*surge))*(.22+.25*crest+.21*veins);
  let shallow=mix(rgb,vec3f(.093,.53,.55),apron*min(1.,amount));
  let contact=shallow*mix(vec3f(.48,.69,.75),vec3f(1.),smoothstep(.0,4.9,d));
  return mix(contact,air,saturate(opacity*amount));
}`,[grain,surf])

const lift=wgslFn(`fn cliffBurst(q:vec2f,site:vec4f,random:vec4f,t:f32,wind:f32,cam:mat4x4f)->vec4f{
  let mist=site.w>.5;
  let ribbon=site.w>1.5;
  let life=select(.85,1.65,mist)*(.94+.31*random.z);
  let phase=fract(t/life+site.z);
  let age=phase*life;
  let crest=inletWave(site.xy,t-age);
  let power=smoothstep(.021,.237,crest);
  if(power<.017){return vec4f(site.x,0.,site.y,0.);}
  let outward=-normalize(site.xy);
  let along=vec2f(-outward.y,outward.x);
  let spill=outward*(.33+age*(1.16+1.15*random.x))+along*(random.y-.5)*(.81+age*2.41);
  let sail=vec2f(wind,0.)*age*age*select(.024,.19,mist);
  let xz=site.xy+spill+sail;
  let up=power*(3.54+3.32*random.z);
  let height=select(age*(up-4.905*age),up*.57*(1.-exp(-2.21*age))-.74*age, mist);
  let center=vec3f(xz.x,.032+height,xz.y);
  let fade=smoothstep(.0,.041,phase)*(1.-smoothstep(.48,1.,phase))*smoothstep(-.06,.17,height);
  let opacity=fade*power*select(1.,select(.31,.58,ribbon),mist);
  let size=select(.112+.25*random.w,(.88+1.77*random.w)*(.49+phase),mist);
  let scale=vec2f(select(.71,1.19,mist),select(1.+.15*abs(up-9.81*age),1.,mist));
  let finger=vec2f(.45*q.x+.35*cam[0].x*q.y,1.36*q.y);
  let corner=select(scale*q,finger,ribbon)*size;
  return vec4f(center+cam[0].xyz*corner.x+cam[1].xyz*corner.y,opacity);
}`,[surf])

export function createCoastalSpray(scene:Scene,cliff:BufferGeometry,ocean:ReturnType<typeof createOcean>){
  const {map,coast}=exposedRocks(cliff)
  const time=uniform(0),wind=uniform(0)
  const water=ocean.mesh.material
  const base=water.colorNode as Node<'vec3'>
  const proximity=texture(map,positionWorld.xz.div(span).add(.5)).r
  water.colorNode=froth({p:positionWorld,rgb:base,t:time,proximity,amount:ocean.foam}) as Node<'vec3'>
  const density=36
  const count=coast.length/2*density
  const site=new InstancedBufferAttribute(new Float32Array(count*4),4)
  const random=new InstancedBufferAttribute(new Float32Array(count*4),4)
  let seed=39127
  const roll=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296
  for(let i=0;i<count;i++){
    const k=2*Math.floor(i/density)
    site.setXYZW(i,coast[k],coast[k+1],roll(),i%7===0?2:i%3===0?1:0)
    random.setXYZW(i,roll(),roll(),roll(),roll())
  }
  const geometry=new InstancedBufferGeometry()
  const plane=new PlaneGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('uv',plane.attributes.uv)
  geometry.setAttribute('position',plane.attributes.position)
  geometry.setAttribute('contact',site)
  geometry.setAttribute('jetSeed',random)
  geometry.instanceCount=count
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const particle=lift({q:positionGeometry.xy,site:attribute('contact','vec4'),random:attribute('jetSeed','vec4'),
    t:time,wind,cam:cameraWorldMatrix}) as Node<'vec4'>
  material.positionNode=particle.xyz
  material.opacityNode=varying(particle.w).mul(uv().sub(.5).length().mul(2).oneMinus().max(0).pow(1.23))
  material.color.setRGB(1.02,1.15,1.25)
  const mesh=new Mesh(geometry,material)
  mesh.frustumCulled=false
  mesh.name='Riviera spindrift'
  mesh.renderOrder=1
  scene.add(mesh)
  return {
    update(t:number,speed:number,enabled:boolean){
      time.value=t
      wind.value=speed
      mesh.visible=enabled
    },
    dispose(){
      water.colorNode=base
      mesh.removeFromParent()
      material.dispose()
      geometry.dispose()
      map.dispose()
    },
  }
}
