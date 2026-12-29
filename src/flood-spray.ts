import { type Camera,
  IndirectStorageBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry,
  StorageBufferAttribute, type Node, type Scene, type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, If, atomicAdd, atomicStore, cameraPosition, cameraWorldMatrix, float, instanceIndex,
  positionGeometry, positionWorld, select, storage, texture3D, uint, uniform, uv, varying, vec3, wgslFn,
} from 'three/tsl'
import {bindLighting,type WaterLightingOptions} from './lighting.js'
import { riverLayout, type RiverLayout, type RiverSource } from './river-layout.js'
import { impactKernel } from './impact-spray.js'
import { noiseVolume } from './noise-volume.js'

const wallNormal=wgslFn(`fn floodWall(c:vec4f,w:vec4f,e:vec4f,s:vec4f,n:vec4f)->vec2f{
  let stage=c.x+c.w;
  let ledge=vec4f(w.w,e.w,s.w,n.w)-stage;
  let rises=smoothstep(vec4f(.015),vec4f(.3),ledge);
  let wall=vec2f(rises.y-rises.x,rises.w-rises.z);
  return wall/max(1.,length(wall));
}`)

/** Instantaneous horizontal exit velocity, vertical speed and signed
 * strength. Negative strength identifies a jet reflecting off a wall.
 * Use wet upstream momentum for impacts: at the boundary itself the
 * normal velocity may have already gone to zero. */
const launch=wgslFn(`fn floodLaunch(
  c:vec4f,w:vec4f,e:vec4f,s:vec4f,n:vec4f,air:vec4f,dx:f32,normal:vec2f,head:vec4f
)->vec4f{
  if(c.x<.018){return vec4f(0.);}
  let u=c.yz/max(.04,c.x);
  let speed=length(u);
  let rear=vec2f(select(e.y/max(.06,e.x),w.y/max(.06,w.x),normal.x>0.),
                 select(n.z/max(.06,n.x),s.z/max(.06,s.x),normal.y>0.));
  let incoming=head.yz/max(.08,head.x);
  let approach=max(max(dot(u,normal),.92*dot(rear,normal)),.84*dot(incoming,normal));
  let wet=smoothstep(.018,.12,c.x);
  let shear=.25*smoothstep(1.6,4.2,speed)*length(normal);
  let impact=wet*max(shear,smoothstep(.32,2.65,approach));
  if(impact>.025){
    let rebound=(u-dot(u,normal)*normal)*.67-normal*(.18+.21*max(0.,approach));
    let up=clamp(.93*max(0.,approach)+.69*sqrt(9.81*c.x),1.6,6.1);
    return vec4f(rebound.x,up,rebound.y,-impact);
  }
  if(speed<1.25){return vec4f(0.);}
  // A moving depth drop excites the toe of a bore, even before foam
  // accumulates. Don't generate spindrift on smooth uniform discharge.
  let axis=u/speed;
  let gradient=.5*vec2f(w.x-e.x,s.x-n.x)/dx;
  let steep=smoothstep(.045,.4,dot(gradient,axis));
  let toe=steep*(1.-smoothstep(.18,.82,c.x))*smoothstep(.018,.075,c.x);
  let convergence=.5*((w.y/max(.04,w.x)-e.y/max(.04,e.x))+
                       (s.z/max(.04,s.x)-n.z/max(.04,n.x)))/dx;
  let roller=wet*smoothstep(1.1,6.8,convergence)*(.36+.64*air.w);
  let energy=max(toe,roller)*smoothstep(1.25,4.,speed);
  let up=clamp((.28+.45*energy)*speed+.45*air.w,1.,3.85);
  let drift=u*(.71+.34*toe);
  return vec4f(drift.x,up,drift.y,energy);
}`)

// Coherent bursts separated by troughs along the toe. Sample once at
// launch so the ballistic trajectory cannot change as a wave passes.
const burst=wgslFn(`fn floodSurge(j:vec4f,i:u32,grid:vec4f,t:f32,c:vec4f,air:vec4f)->vec4f{
  let p=vec2f(f32(i%u32(grid.x)),f32(i/u32(grid.x)))*grid.z;
  let wave=sin(4.67*p.x+2.73*p.y-4.1*t)+sin(-2.4*p.x+1.29*p.y-1.94*t)
    +.73*sin(7.3*p.x-3.6*p.y+t*8.9);
  let crest=smoothstep(-1.37,1.48,wave);
  let lift=select(.41+1.24*crest,.78+.44*crest,j.w<0.);
  let scatter=.74+.36*crest;
  // Sustained breaking: fast turbulent cells feed a low spray even after
  // the wetting front passes. Leave dry banks and closed gates at rest.
  let v=c.yz/max(.06,c.x);
  let roller=smoothstep(.11,.62,air.w)*smoothstep(1.7,4.7,length(v))*smoothstep(.04,.24,c.x);
  let energy=.49*roller*smoothstep(.37,.94,crest);
  if(j.w>=0. && energy>j.w){
    return vec4f(.56*v.x,1.72+1.86*crest,.56*v.y,energy);
  }
  return vec4f(j.x*scatter,j.y*lift,j.z*scatter,j.w*(.21+.79*crest));
}`)

// One billow, two fast fragments of the broken sheet and five drops.
// The independent velocity spread opens the fan as particles climb.
const parcel=wgslFn(`fn floodParcel(
  id:u32,q:vec2f,j:vec4f,h:vec4f,t:f32,cam:mat4x4f,grid:vec4f
)->vec4f{
  let i=id/8u;
  let kind=id%8u;
  let cloud=kind==0u;
  let drop=kind>=3u;
  let wall=j.w<0.;
  var hash=vec4u(id+u32(h.y*149.)*21817u)*vec4u(747796405u,2246822519u,1274126177u,3266489917u)+2891336453u;
  hash=(hash^(hash>>vec4u(16u)))*2246822519u;
  let r=vec4f(hash^(hash>>vec4u(13u)))*(1./4294967296.);
  let age=max(.0,t-h.y);
  let v=j.xz;
  let side=vec2f(-v.y,v.x)/max(.2,length(v));
  let drift=v*(.86+.27*r.x)+side*(r.y-.5)*(.58+.65*j.y);
  let lift=j.y*select(.58+.5*r.w,.84,cloud);
  let drag=select(.49,1.42,cloud);
  let travel=(1.-exp(-drag*age))/drag;
  let offset=(vec2f(f32(i%u32(grid.x)),f32(i/u32(grid.x)))+r.xy-.5*grid.xy)*grid.z;
  if(drop){
    // These are the coarse fragments at the toe of a bore. Bias the
    // distribution toward large drops to keep them visible in the cloud.
    let seed=vec3f(r.w,r.y,.54+.46*r.z);
    let point=impactDrop(vec3f(offset.x,h.x,offset.y),j.xyz,abs(j.w),age,
      vec3f(.73,0.,.3),seed,1.5*q,cam);
    return vec4f(point.xyz,1.38*point.w*(1.-smoothstep(h.z*.66,h.z,age)));
  }
  let xz=offset+drift*travel;
  let g=select(9.81,6.45,cloud);
  let center=vec3f(xz.x,h.x+age*(lift-.5*g*age),xz.y);
  let speed=vec3f(drift.x*exp(-drag*age),lift-g*age,drift.y*exp(-drag*age));
  let d=vec2f(dot(cam[0].xyz,speed),dot(cam[1].xyz,speed));
  let axis=d/max(.001,length(d));
  let radius=select(.043+.068*r.z,
    (.12+.24*r.z+.28*age)*select(1.,1.48,wall),cloud);
  let scale=select(2.6,.6,cloud);
  let xy=radius*(q+axis*(dot(q,axis)*scale*smoothstep(.5,4.,length(d))));
  let point=center+cam[0].xyz*xy.x+cam[1].xyz*xy.y;
  let life=min(h.z,2.*lift/g);
  let envelope=smoothstep(-.014,.038,age)*(1.-smoothstep(.55*life,life,age));
  let alpha=select(.87,.27,cloud);
  let near=smoothstep(.18,.83,distance(point,cam[3].xyz));
  return vec4f(point,alpha*envelope*near*abs(j.w));
}`,[impactKernel])

const light=wgslFn(`fn floodLight(
  p:vec3f,eye:vec3f,q:vec2f,seed:f32,kind:f32,age:f32,key:f32,sun:vec3f,tint:vec3f,
  volume:texture_3d<f32>,smp:sampler
)->vec4f{
  let ray=normalize(p-eye);
  let rim=pow(saturate(dot(ray,sun)),6.);
  let radius2=dot(q,q);
  let drop=kind>2.5;
  let cloud=kind<.5;
  var density=1.;
  if(!drop){
    let st=vec3f(q*select(.32,.53,cloud)+fract(seed*vec2f(.754877,.56984)),
      fract(seed*.38196)+age*.39);
    let a=textureSampleLevel(volume,smp,st,0.);
    density=smoothstep(.25,.67,.62*a.x+.38*a.y)*(.72+.6*a.z);
  }
  let edge=1.-smoothstep(.01,1.,radius2);
  let bright=select(1.,1.25+.84*edge,drop);
  let direct=tint*(.85+rim*1.76)*key;
  let ambient=vec3f(.26,.41,.54)*(.82+.33*edge);
  return vec4f(bright*(ambient+direct),density*edge);
}`)

// Sunlit foam on the outside of a pocket, increasingly muddy core.
// Integrate along a chord in world space so successive fragments in a
// fan open into uneven clumps rather than forming a continuous fog bank.
const sediment=wgslFn(`fn sedimentSpray(
  p:vec3f,eye:vec3f,q:vec2f,seed:f32,kind:f32,age:f32,key:f32,sun:vec3f,tint:vec3f,
  volume:texture_3d<f32>,smp:sampler,cam:mat4x4f
)->vec4f{
  let r2=dot(q,q);
  if(r2>=1.){return vec4f(0.);}
  let rim=pow(saturate(dot(normalize(p-eye),sun)),5.);
  if(kind>2.5){
    // Keep a small glint without saturating the whole coarse drop.
    let core=1.-r2;
    return vec4f(vec3f(.32,.31,.28)+tint*(.91+.6*rim)*key,.74*core*core*core);
  }
  let base=cam[0].xyz*q.x+cam[1].xyz*q.y;
  let st=fract(seed*vec3f(.347,.729,.185))+vec3f(.19,.45,-.27)*age;
  let chord=sqrt(1.-r2);
  var light=vec3f(0.);
  var through=1.;
  for(var i=0;i<3;i++){
    let slice=base+cam[2].xyz*chord*(.62-.62*f32(i));
    let uv=st+.24*slice;
    let billow=textureSampleLevel(volume,smp,uv,0.);
    let fine=textureSampleLevel(volume,smp,uv*3.74+.13*billow.rga,0.);
    let air=.55*billow.r+.23*billow.g+.22*fine.g+.29*(fine.b-.58);
    let depth=chord*.47*smoothstep(.32,.62,air-.37*r2);
    let turn=saturate(.43+.54*dot(sun,slice)+.57*(billow.a-.5));
    let white=smoothstep(.43,1.,air+.22*q.y+.16*turn);
    let fill=mix(vec3f(.17,.107,.062),vec3f(.56,.58,.56),white);
    let direct=tint*key*(.23+turn+.74*rim);
    light+=through*depth*(fill+direct)*(.73+.42*turn+.46*(fine.r-.5));
    through*=1.-depth;
  }
  // Thin only the suspended billow. Keep the dense sheet and drop cores.
  return vec4f(light/max(.001,1.-through),(1.-through)*select(1.,.33,kind<.5));
}`)

export interface FloodSprayOptions extends RiverLayout {
  /** Separate the bore into bursts of aerated, sediment-laden water. */
  sediment?:boolean
  lighting?:WaterLightingOptions
  /** Access to direct sunlight. One means unobstructed. */
  sunAt?:(worldPosition:Node<'vec3'>)=>Node<'float'>
}

/** Ballistic front spray for rapidly advancing shallow water. Borrow the
 * current RiverField buffers. Run update then prepare before each draw. */
export function createFloodSpray(scene:Scene,source:RiverSource,
    options:FloodSprayOptions={}){
  const {state,foam}=source
  const live=bindLighting(options.lighting)
  const {width,height,dx,cells,grid:layout}=riverLayout(source,options)
  const reach=Math.max(1,Math.min(Math.max(width,height),Math.round(1/dx)))
  const grid=uniform(layout),time=uniform(0),reset=uniform(1),skipped=uniform(0)
  const history=new StorageBufferAttribute(cells,4)
  const jets=new StorageBufferAttribute(cells,4)
  const active=new StorageBufferAttribute(new Uint32Array(cells),1)
  const draw=new IndirectStorageBufferAttribute(new Uint32Array([6,0,0,0,0]),1)
  const count=storage(draw,'uint').toAtomic().element(uint(1))
  const indices=storage(active,'uint')
  const water=storage(state,'vec4').toReadOnly(),air=storage(foam,'vec4').toReadOnly()
  const records=storage(history,'vec4'),velocities=storage(jets,'vec4')
  const clear=Fn(()=>{atomicStore(count,uint(0))})().compute(1).setName('Clear flood spray')
  const project=Fn(()=>{
    const i=instanceIndex,row=uint(width),col=i.mod(row)
    const h=records.element(i).toVar()
    const expired=time.sub(h.y).greaterThanEqual(h.z).or(reset.greaterThan(0))
    If(expired,()=>{
      const w=select(col.greaterThan(uint(0)),i.sub(uint(1)),i)
      const e=select(col.lessThan(uint(width-1)),i.add(uint(1)),i)
      const s=select(i.greaterThanEqual(row),i.sub(row),i)
      const n=select(i.lessThan(uint(cells-width)),i.add(row),i)
      const c=water.element(i).toVar()
      const west=water.element(w).toVar(),east=water.element(e).toVar()
      const south=water.element(s).toVar(),north=water.element(n).toVar()
      const normal=(wallNormal(c,west,east,south,north) as Node<'vec2'>).toVar()
      const head=c.add(0).toVar()
      // A reflected hydraulic jump can stand off a metre from the solid.
      // Only read the more distant momentum for wet boundary cells.
      If(c.x.greaterThan(.018).and(normal.dot(normal).greaterThan(.01)),()=>{
        const x=float(col).sub(normal.x.mul(reach)).round().clamp(0,width-1)
        const z=float(i.div(row)).sub(normal.y.mul(reach)).round().clamp(0,height-1)
        head.assign(water.element(uint(x.add(z.mul(width)))))
      })
      const jet=(launch(c,west,east,south,north,air.element(i),grid.z,normal,head) as Node<'vec4'>).toVar()
      if(options.sediment)jet.assign(burst(jet,i,grid,time,c,air.element(i)) as Node<'vec4'>)
      h.z.assign(0)
      If(jet.w.abs().greaterThan(.025),()=>{
        velocities.element(i).assign(jet)
        h.x.assign(c.w.add(c.x))
        // Jitter the re-emission period along a long straight wall.
        h.z.assign(jet.y.mul(.204).mul(float(i).mul(.618034).fract().mul(.34).add(.92)))
        // A seek, offline capture or re-enable may skip many frames of
        // emission. Distribute the first visible burst over that interval.
        const lead=skipped.min(h.z.mul(.55)).mul(float(i).mul(.414214).fract())
        h.y.assign(time.sub(lead))
      })
      records.element(i).assign(h)
    })
    If(h.z.greaterThan(0),()=>{
      const slot=atomicAdd(count,uint(8)).toVar()
      indices.element(slot.div(uint(8))).assign(i)
    })
  })().compute(cells).setName('Latch flood impacts')
  const plane=new PlaneGeometry(2,2)
  const geometry=new InstancedBufferGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position',plane.attributes.position)
  geometry.setAttribute('uv',plane.attributes.uv)
  geometry.instanceCount=cells*8
  geometry.setIndirect(draw)
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const at=storage(active,'uint').toReadOnly().element(instanceIndex.div(uint(8)))
  const h=storage(history,'vec4').toReadOnly().element(at)
  const jet=storage(jets,'vec4').toReadOnly().element(at)
  const kind=instanceIndex.mod(uint(8)),id=at.mul(uint(8)).add(kind)
  const particle=parcel({id,q:positionGeometry.xy,j:jet,h,t:time,cam:cameraWorldMatrix,grid}) as Node<'vec4'>
  const noise=noiseVolume(),volume=texture3D(noise)
  const shade=options.sediment?sediment:light
  const tint=shade({p:positionWorld,eye:cameraPosition,q:uv().mul(2).sub(1),
    ...(options.sediment?{cam:cameraWorldMatrix}:{}),
    seed:varying(float(id)),kind:varying(float(kind)),age:time.sub(varying(h.y)),
    sun:live?.sun??vec3(-.5,.55,-.68).normalize(),tint:live?.key??vec3(1,.73,.42),
    key:options.sunAt?.(positionWorld)??float(1),volume,smp:volume}) as Node<'vec4'>
  material.positionNode=particle.xyz
  material.colorNode=tint.xyz
  material.opacityNode=varying(particle.w).mul(tint.w).min(1)
  const mesh=new Mesh(geometry,material)
  mesh.name='Flood wall jets'
  mesh.visible=false
  mesh.frustumCulled=false
  mesh.renderOrder=3
  scene.add(mesh)
  let disposed=false,enabled=false,previous=-1
  return {
    mesh,
    get time(){return time.value},
    update(_renderer:WebGPURenderer,t:number,{enabled:show=true}:{enabled?:boolean}={}){
      if(disposed)throw Error('Flood spray disposed')
      if(!Number.isFinite(t)||t<0)throw RangeError('Invalid flood time')
      if(!enabled||!show||t<previous)reset.value=1
      time.value=t
      enabled=show
      mesh.visible=show&&previous>=0&&reset.value===0
    },
    prepare(renderer:WebGPURenderer,_camera:Camera){
      if(disposed)throw Error('Flood spray disposed')
      if(!enabled||previous===time.value&&reset.value===0)return
      const gap=reset.value?time.value:time.value-previous
      skipped.value=gap>.25?gap:0
      renderer.compute([clear,project])
      previous=time.value
      reset.value=0
      mesh.visible=true
    },
    dispose(){
      if(disposed)return
      disposed=true
      mesh.removeFromParent()
      clear.dispose()
      project.dispose()
      geometry.dispose()
      material.dispose()
      noise.dispose()
      for(const b of [history,jets,active,draw])b.dispose()
    },
  }
}
