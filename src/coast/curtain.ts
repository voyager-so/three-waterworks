import {DoubleSide,IndirectStorageBufferAttribute,InstancedBufferGeometry,Mesh,MeshBasicNodeMaterial,PlaneGeometry,
  StorageBufferAttribute,type Node,type Texture,type WebGPURenderer} from 'three/webgpu'
import {Fn,If,atomicAdd,atomicStore,cameraPosition,instanceIndex,positionGeometry,positionWorld,
  storage,texture,uint,varying,vec2,vec4,wgslFn} from 'three/tsl'
import {fold} from './barrel-profile.js'
import type {Barrel} from './barrel.js'
import type {CoastField} from './field.js'

// The compact sheet ends in a rounded rim. A second, porous film falls
// away from it. Integrate in the frame of the translating front so only
// the excess outward speed contributes to the horizontal displacement.
const fall=wgslFn(`fn coastalFall(o:vec4f,dir:vec4f,q:vec3f,t:f32,
    map:texture_2d<f32>,smp:sampler)->vec3f{
  let along=vec2f(dir.y,-dir.x);
  let lane=o.xz+along*q.x*.38;
  let age=(.5-q.y)*.158;
  let side=dot(lane,dir.zw);
  let streak=vec2f(.74*side,.81*(t-age));
  let a=textureSampleLevel(map,smp,streak,0.).rg-.5;
  let b=textureSampleLevel(map,smp,streak*4.15+.083*a,0.).rg-.5;
  let xz=lane+age*((.74+.37*a.x+.22*b.y)*dir.xy+.43*b.x*along);
  let y=o.y+.057-age*(.75+.52*a.y+.48*b.x+4.905*age);
  return vec3f(xz.x,y,xz.y);
}`)

const veil=wgslFn(`fn coastalVeil(p:vec3f,eye:vec3f,row:vec2f,dir:vec4f,t:f32,sun:vec3f,key:vec3f,
    gain:f32,foam:f32,map:texture_2d<f32>,smp:sampler)->vec4f{
  let age=.5-row.y;
  let uv=vec2f(dot(p.xz,dir.zw),t-.158*age);
  let large=textureSample(map,smp,uv*vec2f(.74,.81)).rg-.5;
  let ribs=textureSample(map,smp,uv*vec2f(3.9,1.84)+.081*large).rgb-.5;
  let fine=textureSample(map,smp,uv*vec2f(10.5,11.37)+.26*ribs.rg).rgb-.5;
  let lane=textureSample(map,smp,uv*vec2f(.37,1.41)).rg-.5;
  let mass=.46+.53*lane.x+.34*large.y+.42*ribs.r+.82*fine.x-age;
  let edge=1.-smoothstep(.01,.09,abs(mass));
  let sheet=smoothstep(-.18,.16,mass);
  let span=1.-smoothstep(.13,.5,abs(row.x));
  let view=normalize(eye-p);
  let glint=pow(saturate(dot(-view,sun)),4.);
  let beam=vec3f(.027,.33,.23)+key*vec3f(.12,.42,.31)*(.29+glint);
  let air=saturate((.51+.44*ribs.y+.73*fine.y+.46*edge)*foam);
  let lit=mix(beam,vec3f(.32,.59,.62)+key*(.49+.23*glint+.45*fine.y),air);
  let fade=smoothstep(.01,.23,age)*(1.-smoothstep(.66,1.,age));
  return vec4f(lit+.16*edge*key,gain*span*sheet*fade*(.11+.21*air)*smoothstep(-.32,.09,lane.x));
}`)

export function fallingFilm(field:CoastField,barrel:Barrel,tile:Texture,sun:Node<'vec3'>,key:Node<'vec3'>,foam:Node<'float'>){
  const {size,dx,half,tick}=field
  const plane=new PlaneGeometry(1,1,14,9),geometry=new InstancedBufferGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position',plane.attributes.position)
  plane.dispose()
  const count=size*size
  const draw=new IndirectStorageBufferAttribute(new Uint32Array([geometry.index!.count,0,0,0,0]),1)
  geometry.setIndirect(draw)
  geometry.instanceCount=count
  const counter=storage(draw,'uint').toAtomic().element(uint(1))
  const ids=new StorageBufferAttribute(new Uint32Array(count),1)
  const out=storage(ids,'uint')
  const clear=Fn(()=>{atomicStore(counter,uint(0))})().compute(1)
  const pack=Fn(()=>{
    const q=barrel.at(instanceIndex).section
    If(q.z.add(.44).abs().lessThan(.21).and(q.w.greaterThan(.29)).and(q.w.lessThan(.69))
      .and(q.xy.dot(q.xy).greaterThan(.36)),()=>{
      const slot=atomicAdd(counter,uint(1)).toVar()
      out.element(slot).assign(instanceIndex)
    })
  })().compute(count).setName('Find shedding rims')
  const id=storage(ids,'uint').toReadOnly().element(instanceIndex)
  const {section:q,vertex,levels}=barrel.at(id)
  const d=q.xy.normalize()
  const p=vec2(id.mod(uint(size)),id.div(uint(size))).mul(dx).sub(half)
  const distance=q.z.add(.44)
  const root=fold(p.sub(d.mul(distance)),vec4(q.xy,-.44,q.w),levels,vertex.xyz,barrel.axis) as Node<'vec4'>
  const strength=root.w.smoothstep(.64,.97).mul(distance.abs().smoothstep(.065,.21).oneMinus())
    .mul(q.w.smoothstep(.29,.46)).mul(q.w.smoothstep(.59,.69).oneMinus())
  const mat=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide})
  mat.forceSinglePass=true
  const dir=vec4(d,barrel.axis),map=texture(tile)
  mat.positionNode=fall(root,dir,positionGeometry,tick,map,map) as Node<'vec3'>
  const tint=veil(positionWorld,cameraPosition,varying(positionGeometry.xy),varying(dir),tick,sun,key,
    varying(strength),foam,map,map) as Node<'vec4'>
  mat.colorNode=tint.rgb
  mat.opacityNode=tint.w
  const mesh=new Mesh(geometry,mat)
  mesh.name='Shedding lip'
  mesh.renderOrder=-98
  mesh.frustumCulled=false
  return {mesh,
    update(renderer:WebGPURenderer){renderer.compute([clear,pack])},
    dispose(){
      mesh.removeFromParent()
      for(const resource of [clear,pack,draw,ids,mat,geometry])resource.dispose()
    },
  }
}
