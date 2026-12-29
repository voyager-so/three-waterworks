import { StorageBufferAttribute,type Camera,type Node,type Scene,type WebGPURenderer } from 'three/webgpu'
import { Fn, If, Loop, atomicMax, float, instanceIndex, storage, texture3D, uint, uniform, vec3, vec4, wgslFn } from 'three/tsl'
import type {WaterLightingOptions} from './lighting.js'
import {riverLayout,type RiverLayout,type RiverSource} from './river-layout.js'
import {noiseVolume} from './noise-volume.js'
import {flight,sprayCloud,sprayParticles} from './spray-cloud.js'

/** Extract the foot of steep steps once from RiverField's immutable CPU
 * bathymetry. Each record points to the wall toe and a feeder 1.2 m back.
 * Smooth the horizontal normal over five cells, avoiding grid-aligned jets. */
function sitesFor(state:StorageBufferAttribute,w:number,h:number,dx:number){
  const bed=state.array
  const step=Math.max(.72,2.4*dx)
  // Deterministic reservoir sampling bounds both scratch space and draw
  // work even on rough 2048² beds. Keep every site for short walls.
  const limit=1024
  const sites=new Float32Array(limit*4)
  let seen=0,seed=84157
  const at=(x:number,z:number)=>Math.min(w-1,Math.max(0,x))+w*Math.min(h-1,Math.max(0,z))
  const count=(i:number)=>bed[4*i+3]
  for(let i=0;i<w*h;i++){
    const x=i%w,z=Math.floor(i/w),base=count(i)
    if(Math.max(count(at(x-1,z)),count(at(x+1,z)),count(at(x,z-1)),count(at(x,z+1)))<base+step)continue
    let nx=0,nz=0
    for(let u=-2;u<=2;u++)for(let v=-2;v<=2;v++){
      const depth=count(at(x+u,z+v))-base
      const k=Math.max(0,Math.min(1,depth/step))/(1+u*u+v*v)
      nx+=u*k;nz+=v*k
    }
    const len=Math.hypot(nx,nz)
    if(len<.1)continue
    nx/=len;nz/=len
    let j=seen++
    if(j>=limit){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      j=Math.floor((seed/4294967296)*seen)
      if(j>=limit)continue
    }
    const reach=Math.max(1,1.2/dx)
    sites[4*j]=i
    sites[4*j+1]=at(Math.round(x-reach*nx),Math.round(z-reach*nz))
    sites[4*j+2]=nx
    sites[4*j+3]=nz
  }
  const n=Math.min(limit,seen)
  return {n,buffer:new StorageBufferAttribute(sites.slice(0,4*Math.max(1,n)),4)}
}

// A ring of short impulses rather than a single peak held for a whole
// splash. Each crest can feed a rising front while the last one drains.
const slots=48,rate=12
const launch=wgslFn(`fn impactEvent(old:vec4f,c:vec4f,feed:vec4f,foam:vec4f,
    wall:vec4f,t:f32,storm:f32)->vec4f{
  if(old.z>0.&&floor(t*${rate}.)==floor(old.x*${rate}.)){return old;}
  let axis=wall.zw;
  let stage=c.w+c.x;
  let incoming=dot(feed.yz,axis)/max(.06,feed.x);
  let toe=dot(c.yz,axis)/max(.06,c.x);
  let head=max(0.,stage-feed.x-feed.w);
  let turbulence=saturate(foam.w+.36*foam.x);
  let load=max(max(toe,incoming),sqrt(19.62*head)*turbulence);
  let wet=smoothstep(.055,.33,c.x)*smoothstep(.05,.52,max(c.x,feed.x));
  let jet=storm*smoothstep(2.4,3.32,stage)*smoothstep(1.56,3.24,load);
  let power=wet*smoothstep(.83,4.26,load)*(.88+.12*turbulence)*(1.+.26*jet);
  if(power<.18){return vec4f(0.);}
  let along=dot(feed.yz,vec2f(-axis.y,axis.x))/max(.06,feed.x);
  return vec4f(t,stage,power,clamp(along,-4.,4.));
}`)

const path=wgslFn(`fn impactFlight(id:u32,h:vec4f,s:vec4f,g:vec4f,t:f32,storm:f32,gain:f32,rootMass:f32)->mat3x3f{
  let elapsed=t-h.x;
  if(h.z<=0.||elapsed<0.||elapsed>=3.7){return mat3x3f();}
  let i=u32(s.x);
  let p=(vec2f(f32(i%u32(g.x)),f32(i/u32(g.x)))+.5-.5*g.xy)*g.z;
  let stamp=u32(h.x*60.)*937u;
  let r=spraySeed(id+stamp);
  // Neighbours in a packet leave the same eddy. Most of the spray
  // keeps this velocity until the smaller drops peel away under drag.
  let group=spraySeed(id/8u+stamp+371u);
  let age=elapsed-(.74*group.y+.26*r.z)/${rate}.;
  if(age<=0.){return mat3x3f();}
  let n=s.zw;
  let tangent=vec2f(-n.y,n.x);
  let lane=dot(p,vec2f(1.31,1.67))+.98*h.x;
  let fold=sin(lane+sin(2.2*p.y-2.53*h.x));
  let fan=sin(2.3*p.y-1.82*p.x+2.1*h.x);
  let core=smoothstep(-.83,.63,.76*fold+.43*fan);
  // Each eight-sample packet has one ligament, two windborne wakes
  // and five small droplets. Lane two also supplies the landing probe.
  let thick=id%8u==2u;
  let mist=id%8u==0u||id%8u==6u;
  let drop=!thick&&!mist;
  let breakup=select(.16,.62,drop);
  // A travelling focus favours one flank of the rock during an impact.
  let bias=sin(-1.86+.246*h.x+.086*p.y);
  let focus=1.+storm*.187*bias*tanh(.37*(p.x+1.));
  let lift=(4.1+9.3*h.z)*(.71+.24*core+.09*fan)*focus;
  // The reflected bore leaves a slower skirt at the toe. It feeds the
  // returning wash while the faster centre is still rising.
  let skirt=group.x<.31;
  let speed=select(1.,.46,skirt)*lift*(.76+.37*group.x+breakup*(r.y-.5)*.41);
  let spread=1.02*fold+.38*h.w+2.37*(group.z-.5)+breakup*3.4*(r.x-.5);
  let outward=(1.01+1.18*h.z)*(.74+.31*fan)+2.12*(group.w-.5)+breakup*2.9*(r.w-.5);
  let kick=tangent*spread-n*outward;
  let v=vec3f(kick.x,speed,kick.y);
  let start=p+g.z*(r.xw-.5)-.04*n;
  let origin=vec3f(start.x,h.y-.09+.19*r.y,start.y);
  let gust=vec2f(6.5,4.6)+vec2f(1.5,-1.2)*fold;
  let wind=vec3f(gust.x,0.,gust.y)*mix(.29,1.,storm);
  // The rising water entrains air only after the parent ligament
  // stretches. Integrate again from separation with a shorter drag time.
  let separate=min(age,.04+r.y*r.y*1.51);
  let parent=sprayFlight(origin,v,separate,.245,wind,0.,0.);
  let dt=age-separate;
  let drag=select(select(.19+.16*group.z,.42+1.17*r.z,drop),1.24+1.41*r.z,mist);
  let fine=.003+.009*r.w*r.w*r.w;
  // The packet stretches into a wet root and thin fingers. Sheared mist
  // expands faster than it gains mass, so the detached veil fades.
  let opening=smoothstep(.19,1.13,age);
  let veil=(.19+.22*age+.12*dt)*(.5+1.01*r.x);
  let ligament=mix(.163,.015,smoothstep(.12,.86+.64*r.z,age))*(.46+.96*group.z);
  let radius=select(select(fine,veil,mist),ligament,thick)*sqrt(gain);
  let density=select(4.7,(.174-.112*opening)/(1.+dt*dt*2.52),mist);
  let fade=smoothstep(0.,.061,age)*(1.-smoothstep(2.43,3.58,age));
  let mass=select(density,rootMass,thick)*fade*h.z*(.59+.63*core)*select(1.,1.68,skirt);
  var parcel=sprayFlight(parent[0],parent[1],dt,drag,wind,radius,mass);
  // The air entrained in the rising column shields the centre. Exposed
  // parcels see the full crosswind as they pull clear of the front.
  let exposure=mix(.21+.27*r.z,1.,smoothstep(.33,1.62,age+.43*dt));
  parcel[2].z=bitcast<f32>(pack2x16float(exposure*wind.xz));
  return parcel;
}`,[flight])

// Sample one falling clump per packet. Only the coverage channel is
// writable. Positive float bits have the same ordering as unsigned ints.
const landing=wgslFn(`fn sprayLanding(f:mat3x3f,g:vec4f)->vec4f{
  let cell=floor(f[0].xz/g.z+.5*g.xy);
  let speed=-f[1].y;
  if(f[2].y<=0.||speed<.4||any(cell<vec2f(1.))||any(cell>=g.xy-1.)){return vec4f(0.);}
  return vec4f(dot(cell,vec2f(1.,g.x)),f[0].y,speed,f[2].y);
}`)
const coverage=wgslFn(`fn sprayWash(hit:vec4f,c:vec4f)->u32{
  let gap=c.x+c.w-hit.y;
  let wet=smoothstep(.015,.17,c.x);
  let contact=smoothstep(-.19,.04,gap)*(1.-smoothstep(.13,.13+hit.z*.04,gap));
  return bitcast<u32>(wet*contact*saturate(hit.w*4.1));
}`)

/** Sparse spray from fixed, steep bed rises. Supply RiverField's original
 * state and foam buffers. update() then prepare() once per simulated frame.
 * Zero relief is allowed and results in no draws or compute submissions. */
export function createImpactPlumes(scene:Scene,source:RiverSource,
    options:RiverLayout & {lighting?:WaterLightingOptions;windTorn?:boolean;returnFoam?:boolean;quality?:'low'|'medium'|'high'|'ultra';focus?:Node<'vec3'>}={}){
  const {state,foam}=source
  const {width,height,dx,grid:layout}=riverLayout(source,options)
  if(options.returnFoam&&state===foam)throw RangeError('Expected separate river foam matching the state')
  const {n,buffer}=sitesFor(state,width,height,dx)
  const time=uniform(0),reset=uniform(1),grid=uniform(layout)
  const high=options.quality!=='medium'&&options.quality!=='low'
  const batch=high?48:16
  const perSite=Math.min(batch,Math.max(8,8*Math.floor(491520/(8*slots*Math.max(1,n)))))
  const events=new StorageBufferAttribute(Math.max(1,n*slots),4)
  const storm=float(Number(!!options.windTorn))
  const wall=storage(buffer,'vec4').toReadOnly()
  const water=storage(state,'vec4').toReadOnly(),air=storage(foam,'vec4').toReadOnly()
  const write=storage(events,'vec4'),read=storage(events,'vec4').toReadOnly()
  const pass=Fn(()=>{
    const i=instanceIndex
    const start=i.mul(uint(slots))
    If(reset.greaterThan(0),()=>{
      Loop({type:'uint',start:0,end:slots},({i:k})=>{
        write.element(start.add(k)).assign(vec4(0))
      })
    })
    const current=write.element(start.add(uint(time.mul(rate)).mod(uint(slots))))
    const s=wall.element(i).toVar()
    const toe=uint(s.x),head=uint(s.y)
    current.assign(launch(current,water.element(toe),water.element(head),air.element(toe),s,time,storm))
  })().compute(Math.max(n,1)).setName('Sample cliff impact energy')
  function trajectory(id:Node<'uint'>,rootMass:number){
    const j=id.div(uint(perSite))
    return path({id,h:read.element(j),s:wall.element(j.div(uint(slots))),g:grid,t:time,storm,gain:float(48/perSite),rootMass:float(rootMass)}) as Node<'mat3'>
  }
  const wash=options.returnFoam?Fn(()=>{
    // Keep the deposited coverage independent of optical thickening.
    const spray=trajectory(instanceIndex.mul(uint(8)).add(uint(2)),.89)
    const hit=(landing(spray,grid) as Node<'vec4'>).toVar()
    const bins=storage(foam,'uint').toAtomic()
    If(hit.w.greaterThan(0),()=>{
      const cell=uint(hit.x)
      const value=(coverage(hit,water.element(cell)) as Node<'uint'>).toVar()
      If(value.greaterThan(uint(0)),()=>{
        for(const offset of [0,1,-1,width,-width]){
          atomicMax(bins.element(cell.add(uint(offset>>>0)).mul(uint(4))),value)
        }
      })
    })
  })().compute(Math.max(1,n*slots*perSite/8)).setName('Deposit falling spray'):null
  const sample=trajectory(instanceIndex,1.34)
  const noise=noiseVolume(),volume=texture3D(noise)
  const split=options.focus??vec3(0)
  const particles=sprayParticles(n*slots*perSite,sample,volume,split)
  particles.name='Wind-torn plumes'
  const cloud=sprayCloud(scene,particles,high,options.lighting,vec3(-.6,.32,-.73).normalize(),undefined,true)
  const mesh=cloud.mesh
  mesh.visible=false
  let owner:WebGPURenderer|undefined,disposed=false,enabled=false,previous=-1
  return {
    mesh,particles,volume,objects:[mesh,particles],
    get time(){return time.value},
    update(_renderer:WebGPURenderer,t:number,{enabled:show=true}:{enabled?:boolean}={}){
      if(disposed)throw Error('Impact plumes disposed')
      if(!Number.isFinite(t)||t<0)throw RangeError('Invalid plume time')
      if(!enabled||!show||t<previous)reset.value=1
      time.value=t
      enabled=show
      mesh.visible=n>0&&show&&previous>=0&&reset.value===0
    },
    prepare(renderer:WebGPURenderer,_camera:Camera){
      if(disposed)throw Error('Impact plumes disposed')
      if(!enabled||!n)return
      if(!renderer.hasInitialized())throw Error('Initialize renderer before preparing plumes')
      if(owner&&owner!==renderer)throw Error('Impact plumes belong to another renderer')
      if(previous===time.value&&reset.value===0)return
      owner=renderer
      renderer.compute(pass)
      if(wash)renderer.compute(wash)
      previous=time.value
      reset.value=0
      mesh.visible=true
    },
    dispose(){
      if(disposed)return
      disposed=true
      cloud.dispose()
      pass.dispose()
      wash?.dispose()
      noise.dispose()
      events.dispose()
      buffer.dispose()
    },
  }
}
