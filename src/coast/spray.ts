import {barrelJet,type Barrel} from './barrel.js'
import {InstancedBufferGeometry,Mesh,MeshBasicNodeMaterial,PlaneGeometry,StorageBufferAttribute,
  type Node,type Scene,type UniformNode,type WebGPURenderer} from 'three/webgpu'
import {Fn,If,vec4,mix,atomicAdd,atomicStore,cameraPosition,cameraWorldMatrix,instanceIndex,positionGeometry,storage,texture,uint,uv,varying,wgsl,wgslFn} from 'three/tsl'
import {lip} from './front.js'
import type {CoastField} from './field.js'
import {frothTexture} from '../spectral/froth.js'

const random=wgsl(`fn saltSeed(id:u32)->vec4f{
  var s=(vec4u(id)+vec4u(41u,83u,137u,293u))*747796405u+2891336453u;
  s=((s>>((s>>vec4u(28u))+4u))^s)*277803737u;
  return vec4f((s>>vec4u(22u))^s)/4294967296.;
}`)

const travel=wgslFn(`fn saltArc(p:vec3f,id:u32,birth:vec4f,jet:vec4f,t:f32,eye:vec3f,cam:mat4x4f)->vec4f{
  let dt=t-birth.w;
  if(dt>.53||jet.w==0.){return vec4f(0.);}
  let plume=(id%4u)==0u;
  let seed=saltSeed(id%4u+u32((birth.x+100.)*371.)+u32(birth.w*60.)*2371u);
  var speed=jet.xyz*(.69+.54*seed.y)+vec3f(seed.x-.5,0.,seed.z-.5)*1.86;
  // Let some impact mist settle into the broken water. The narrow
  // droplets keep their full ballistic launch velocity.
  if(plume && jet.w<0.){speed.y*=.37;}
  let centre=birth.xyz+speed*dt-vec3f(0.,4.905*dt*dt,0.);
  let fade=1.-smoothstep(.02,.44, birth.y-centre.y);
  let weight=smoothstep(0.,.047,dt)*(1.-smoothstep(.28,.53,dt))*fade*abs(jet.w)
    *smoothstep(.32,2.25,length(centre-eye));
  var q=p.xy;
  if(!plume){
    let v=speed-vec3f(0.,9.81*dt,0.);
    let motion=vec2f(dot(cam[0].xyz,v),dot(cam[1].xyz,v));
    q+=motion*dot(q,motion)*.115;
  }
  let drop=min(.004+.016*seed.w*seed.w,.0024*length(centre-eye));
  let scale=select(drop,.083+.17*seed.w+.28*dt,plume);
  let vertex=centre+(cam[0].xyz*q.x+cam[1].xyz*q.y)*scale;
  return vec4f(vertex,weight*select(1.45,.038,plume));
}`,[random])

// A bounded ring of launches. Store the launch, not the current cell:
// droplets keep their original momentum after the bore has passed.
export function coastSpray(scene:Scene,{size,dx,half,state,air,tick}:CoastField,time:UniformNode<'float',number>,batch:number,barrel?:Barrel){
  const count=batch*32
  const head=new StorageBufferAttribute(new Uint32Array(1),1)
  const starts=new StorageBufferAttribute(count,4),jets=new StorageBufferAttribute(count,4)
  const cursor=storage(head,'uint').toAtomic().element(uint(0))
  const write=storage(starts,'vec4'),velocity=storage(jets,'vec4')
  const field=storage(state,'vec4').toReadOnly(),bubbles=storage(air,'vec4').toReadOnly()
  const launch=wgslFn(`fn saltJet(i:u32,c:vec4f,foam:vec4f,t:f32)->vec4f{
    let v=c.yz/max(c.x,.01);
    let p=vec2f(f32(i%${size}u),f32(i/${size}u))*${dx}-${half.toFixed(1)};
    let split=coastLip(p,t).x;
    let crown=smoothstep(.025,.31,c.w+c.x);
    let f=smoothstep(.09,.76,foam.w)*smoothstep(.079,.24,c.x)*crown*
      max(.22+.78*split,smoothstep(-.41,.04,c.w));
    let seed=saltSeed(i+u32(t*60.)*105943u);
    if(seed.w>f*.72){return vec4f(0.);}
    let slam=saturate(c.w+1.)*smoothstep(.35,1.24,c.x+c.w);
    let lift=(.77+1.49*f+1.09*slam)*(.65+.65*seed.z);
    let side=(seed.xy-.5)*1.48+v*(1.06+.61*seed.z);
    return vec4f(side.x,lift,side.y,f);
  }`,[random,lip])
  const birth=wgslFn(`fn saltStart(i:u32,c:vec4f,t:f32)->vec4f{
    let p=vec2f(f32(i%${size}u),f32(i/${size}u))*${dx}-${half.toFixed(1)};
    let jitter=saltSeed(i+u32(t*60.)).xy-.5;
    let h=c.x+c.w;
    let lean=smoothstep(.12,.54,c.x)*smoothstep(.05,.53,h);
    let origin=p+jitter*${dx}+.23*lean*c.yz/max(.01,c.x);
    return vec4f(origin.x,h+lean*(.16*h+.22),origin.y,t);
  }`,[random])
  const reset=Fn(()=>{atomicStore(cursor,uint(0))})().compute(1).setName('Reset coast launches')
  const emit=Fn(()=>{
    const i=instanceIndex,c=field.element(i)
    const jet=(launch(i,c,bubbles.element(i),tick) as Node<'vec4'>).toVar()
    const lip=barrel?.at(i)
    if(lip)jet.assign(barrelJet(lip.vertex,lip.section,jet,i,tick))
    If(jet.w.greaterThan(.01),()=>{
      const j=atomicAdd(cursor,uint(1)).toVar()
      If(j.lessThan(uint(batch)),()=>{
        const slot=uint(tick.mul(60).round()).mod(uint(32)).mul(uint(batch)).add(j)
        const start=birth(i,c,tick) as Node<'vec4'>
        write.element(slot).assign(lip?mix(start,vec4(lip.vertex.xyz,tick),lip.vertex.w):start)
        // Keep the original intensity in the magnitude. A negative
        // sign marks a low mist plume on every third impact cell.
        if(lip){
          const impact=lip.vertex.w.greaterThan(.1).and(jet.y.greaterThan(3)).and(i.mod(uint(3)).equal(0))
          jet.w.assign(impact.select(jet.w.negate(),jet.w))
        }
        velocity.element(slot).assign(jet)
      })
    })
  })().compute(size*size).setName('Coast spray')
  const quad=new PlaneGeometry(),geometry=new InstancedBufferGeometry()
  geometry.setIndex(quad.index)
  geometry.setAttribute('position',quad.attributes.position)
  geometry.setAttribute('uv',quad.attributes.uv)
  geometry.instanceCount=count*4
  const id=instanceIndex.div(uint(4))
  const arc=travel(positionGeometry,instanceIndex,storage(starts,'vec4').toReadOnly().element(id),
    storage(jets,'vec4').toReadOnly().element(id),time,cameraPosition,cameraWorldMatrix) as Node<'vec4'>
  const map=frothTexture()
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  material.positionNode=arc.xyz
  material.color.setRGB(1.25,1.36,1.44)
  // Fade spray landing beyond the moving waterline before it can hang over dry sand.
  const landing=arc.xz.add(half).div(dx).round().clamp(0,size-1)
  const cell=field.element(uint(landing.x.add(landing.y.mul(size))))
  const wet=cell.x.smoothstep(.003,.065).mul(arc.y.sub(cell.x.add(cell.w)).smoothstep(-.075,.046))
  material.opacityNode=varying(arc.w.mul(wet)).mul(uv().sub(.5).length().mul(-2).add(1).max(0))
    .mul(texture(map,uv().mul(.32)).r.mul(2)).saturate()
  const mesh=new Mesh(geometry,material)
  mesh.name='Coast spray'
  mesh.frustumCulled=false
  mesh.renderOrder=1
  scene.add(mesh)
  return {
    mesh,
    step(renderer:WebGPURenderer){if(mesh.visible)renderer.compute([reset,emit])},
    dispose(){
      mesh.removeFromParent()
      for(const resource of [reset,emit,head,starts,jets,map,geometry,material])resource.dispose()
    },
  }
}
