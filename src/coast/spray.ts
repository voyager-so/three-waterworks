import {flight,sprayCloud,sprayParticles} from '../spray-cloud.js'
import {noiseVolume} from '../noise-volume.js'
import type {WaterLightingOptions} from '../lighting.js'
import {barrelJet,type Barrel} from './barrel.js'
import {InstancedBufferGeometry,Mesh,MeshBasicNodeMaterial,PlaneGeometry,StorageBufferAttribute,
  type Node,type Scene,type UniformNode,type WebGPURenderer} from 'three/webgpu'
import {Fn,If,texture3D,vec2,vec3,vec4,mix,atomicAdd,atomicStore,cameraPosition,cameraWorldMatrix,instanceIndex,positionGeometry,storage,texture,uint,uv,varying,wgsl,wgslFn} from 'three/tsl'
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

// Split a launch into a dense root, a torn streamer and detached beads.
// They inherit the same impulse, with more wind drag on the fine mist.
// Query the landing column at the current tick, including dry rocks.
const flightPath=wgslFn(`fn shoreFlight(id:u32,birth:vec4f,jet:vec4f,t:f32,eye:vec3f)->mat3x3f{
  let dt=t-birth.w;
  if(dt<=0.||dt>=.53||jet.w==0.){return mat3x3f();}
  let part=id%4u;
  let seed=spraySeed(part+u32((birth.x+128.)*317.)+u32(birth.w*60.)*2371u);
  let mist=part==0u;
  let clump=part<2u;
  let impact=jet.w>1.;
  let strength=select(jet.w,jet.w-1.,impact);
  let drift=vec3f(-.97,0.,2.11);
  let scatter=(seed.xz-.5)*select(1.67,.84,impact);
  let speed=jet.xyz*(.68+.52*seed.y)+vec3f(scatter.x,0.,scatter.y);
  let drag=select(.51,2.7,mist);
  // A short dense skirt follows the strike. Only beads reach the
  // full ballistic height. The fan opens as the root loses opacity.
  let root=clump && impact;
  let size=select(.0013+.0074*seed.w*seed.w,.009+.019*seed.w*seed.w,clump);
  let radius=select(size*(.69+.31*strength),.029+.057*seed.w+.091*dt,root)*select(1.,2.2,mist);
  let tau=select(2.14,select(.39,.055,mist),clump)*select(1.,1.38,root);
  let fade=smoothstep(0.,.022,dt)*(1.-smoothstep(.07,select(.53,.31,clump),dt));
  let lift=select(.98,select(.67,.31,mist),clump);
  let launch=vec3f(speed.x,speed.y*lift,speed.z);
  var parcel=sprayFlight(birth.xyz,launch,dt,drag,drift,radius,tau*strength*fade);
  parcel[2].y*=smoothstep(.27,select(1.18,2.43,clump),length(parcel[0]-eye));
  return parcel;
}`,[flight])
const land=wgslFn(`fn shoreLand(parcel:mat3x3f,c:vec4f)->mat3x3f{
  var spray=parcel;
  spray[2].y*=smoothstep(-.04,.078,parcel[0].y-c.w-c.x);
  return spray;
}`)
const centre=wgslFn('fn shoreCentre(parcel:mat3x3f)->vec2f{return parcel[0].xz;}')

type ShoreSpray={lighting?:WaterLightingOptions;sun:Node<'vec3'>;ultra:boolean}

// A bounded ring of launches. Store the launch, not the current cell:
// droplets keep their original momentum after the bore has passed.
export function coastSpray(scene:Scene,{size,dx,half,state,air,tick}:CoastField,time:UniformNode<'float',number>,batch:number,barrel?:Barrel,shore?:ShoreSpray){
  const rows=32,count=batch*rows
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
  const birth=wgslFn(`fn saltStart(i:u32,c:vec4f,t:f32,weight:f32)->vec4f{
    let p=vec2f(f32(i%${size}u),f32(i/${size}u))*${dx}-${half.toFixed(1)};
    let jitter=saltSeed(i+u32(t*60.)).xy-.5;
    let h=c.x+c.w;
    let lean=smoothstep(.12,.54,c.x)*smoothstep(.05,.53,h)${shore?'*select(.73,0.,weight>1.)':''};
    let origin=p+jitter*${dx}+.23*lean*c.yz/max(.01,c.x);
    return vec4f(origin.x,h+lean*(.16*h+.22),origin.y,t);
  }`,[random])
  // Resolve only the component of incoming momentum normal to the bank.
  // Let the rest carry the fan along the rock as the bore splits.
  const strike=wgslFn(`fn shoreStrike(i:u32,c:vec4f,g:vec2f,slope:vec2f,t:f32,jet:vec4f)->vec4f{
    let v=c.yz/max(.02,c.x);
    let wall=g/max(.01,length(g));
    let toward=max(0.,dot(v,wall));
    let stage=c.x+c.w;
    let slam=smoothstep(.52,1.23,length(g))*smoothstep(.53,1.83,toward)
      *smoothstep(.063,.27,c.x)*smoothstep(-.14,.45,stage);
    let front=smoothstep(.14,.89,dot(slope,v))*smoothstep(.08,.35,c.x)*smoothstep(-.19,.29,stage);
    let r=saltSeed(i+u32(60.*t)*13731u);
    if(slam>.13 && r.z<slam){
      let tangent=v-wall*toward;
      let side=tangent-wall*(.28+1.41*r.w)+(r.xy-.5)*1.4;
      let speed=(1.64+3.91*slam)*(.79+.47*r.x);
      return vec4f(side.x,speed,side.y,1.+slam);
    }
    if(r.w<.31*front){
      let side=v*1.37+(r.xy-.5)*1.65;
      return vec4f(side.x,(1.19+2.11*front)*(.65+.67*r.z),side.y,front);
    }
    return jet*smoothstep(.11,.39,c.x)*smoothstep(.12,.72,front);
  }`,[random])
  const reset=Fn(()=>{atomicStore(cursor,uint(0))})().compute(1).setName('Reset coast launches')
  const emit=Fn(()=>{
    const i=instanceIndex,c=field.element(i)
    const jet=(launch(i,c,bubbles.element(i),tick) as Node<'vec4'>).toVar()
    if(shore){
      const row=uint(size)
      If(c.x.greaterThan(.06).and(i.greaterThan(row)).and(i.lessThan(uint(size*size-size-1)))
        .and(i.mod(row).greaterThan(uint(0))).and(i.mod(row).lessThan(uint(size-1))),()=>{
        const across=field.element(i.add(uint(1))).sub(field.element(i.sub(uint(1))))
        const along=field.element(i.add(row)).sub(field.element(i.sub(row)))
        const g=vec2(across.w,along.w).div(2*dx)
        const slope=g.add(vec2(across.x,along.x).div(2*dx)).negate()
        jet.assign(strike(i,c,g,slope,tick,jet))
      })
    }
    const lip=barrel?.at(i)
    if(lip)jet.assign(barrelJet(lip.vertex,lip.section,jet,i,tick))
    If(jet.w.greaterThan(.01),()=>{
      const j=atomicAdd(cursor,uint(1)).toVar()
      If(j.lessThan(uint(batch)),()=>{
        const slot=uint(tick.mul(60).round()).mod(uint(rows)).mul(uint(batch)).add(j)
        const start=birth(i,c,tick,jet.w) as Node<'vec4'>
        write.element(slot).assign(lip?mix(start,vec4(lip.vertex.xyz,tick),lip.vertex.w):start)
        // Keep the original intensity in the magnitude. A negative
        // sign marks a low mist plume on every third impact cell.
        if(lip&&!shore){
          const impact=lip.vertex.w.greaterThan(.1).and(jet.y.greaterThan(3)).and(i.mod(uint(3)).equal(0))
          jet.w.assign(impact.select(jet.w.negate(),jet.w))
        }
        velocity.element(slot).assign(jet)
      })
    })
  })().compute(size*size).setName('Coast spray')
  if(shore){
    const id=instanceIndex.div(uint(4))
    const arc=flightPath(instanceIndex,storage(starts,'vec4').toReadOnly().element(id),
      storage(jets,'vec4').toReadOnly().element(id),time,cameraPosition) as Node<'mat3'>
    const q=(centre(arc) as Node<'vec2'>).add(half).div(dx).round().clamp(0,size-1)
    const sample=land(arc,field.element(uint(q.x.add(q.y.mul(size))))) as Node<'mat3'>
    const volume=noiseVolume(48)
    const particles=sprayParticles(count*4,sample,texture3D(volume),vec3(0),1/114,instanceIndex.mod(uint(4)).equal(0))
    const cloud=sprayCloud(scene,particles,shore.ultra,shore.lighting,shore.sun,vec3(.87,.94,.99),true)
    return {
      mesh:cloud.mesh,
      step(renderer:WebGPURenderer){if(cloud.mesh.visible)renderer.compute([reset,emit])},
      dispose(){
        cloud.dispose()
        for(const resource of [reset,emit,head,starts,jets,volume])resource.dispose()
      },
    }
  }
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
