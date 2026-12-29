import { type Camera, type Vector4,
  InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry,
  type Node, type Scene, StorageBufferAttribute, IndirectStorageBufferAttribute, type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, If, atomicAdd, atomicStore, cameraPosition, cameraProjectionMatrix, cameraWorldMatrix, instanceIndex, screenSize, positionGeometry, storage, texture3D, uint, uniform, uv, varying, vec3, wgslFn,
} from 'three/tsl'

import {flight,sprayCloud,sprayParticles} from './spray-cloud.js'
import {noiseVolume} from './noise-volume.js'
import {lightSpray,type WaterLightingOptions} from './lighting.js'
import { riverEnd, riverLayout, type RiverLayout, type RiverSource } from './river-layout.js'

const intensity = wgslFn(`fn rapidEnergy(index:u32,c:vec4f,air:vec4f,grid:vec4f)->f32{
  let xz=(vec2f(f32(index%u32(grid.x)),f32(index/u32(grid.x)))+.5-.5*grid.xy)*grid.z;
  let speed=length(c.yz/max(.04,c.x));
  return smoothstep(.14,.91,air.w)*smoothstep(.22,1.7,speed)
    *smoothstep(.015,.16,c.x)*(1.-riverEndFade(xz.y,grid,3.,.2));
}`,[riverEnd])

// One broad, short-lived burst and two stretched droplets per cell. The
// hydraulic field provides launch direction and the tracer holds turbulence.
// Re-evaluate the launch from the current field, avoiding a particle cache.
const burst = wgslFn(`fn rapidBurst(p:vec3f,id:u32,c:vec4f,energy:f32,time:f32,cam:mat4x4f,grid:vec4f)->vec4f{
  let index=id/3u;
  let xz=(vec2f(f32(index%u32(grid.x)),f32(index/u32(grid.x)))+.5-.5*grid.xy)*grid.z;
  let velocity=c.yz/max(.04,c.x);
  let speed=length(velocity);
  if(energy<.018){return vec4f(0.);}

  // Decorrelate cycle and position without a per-instance attribute stream.
  var h=vec4u(id)*vec4u(747796405u,2246822519u,1274126177u,3266489917u)+2891336453u;
  h=(h^(h>>vec4u(16u)))*2246822519u;
  let r=vec4f(h^(h>>vec4u(13u)))*(1./4294967296.);
  let plume=(id%3u)==0u;
  let life=select(.31+.34*r.z,.23+.17*r.z,plume);
  let phase=fract(r.w+time/life);
  let age=phase*life;
  let normal=vec2f(-velocity.y,velocity.x)/max(.01,speed);
  let drift=velocity*(.27+.25*r.x)+normal*(r.y-.5)*1.72;
  let centre=xz+grid.z*(r.xy-.5)+drift*age;
  let lift=4.905*life*(.51+.49*energy);
  let rise=age*(lift-4.905*age);
  let y=c.w+c.x+.018+rise;
  let visibility=smoothstep(0.,.13,phase)*(1.-smoothstep(.61,1.,phase))*energy
    *smoothstep(-.04,.03,rise);
  var q=p.xy;
  if(!plume){
    let motion=vec3f(drift.x,lift-9.81*age,drift.y);
    let screen=vec2f(dot(cam[0].xyz,motion),dot(cam[1].xyz,motion));
    q+=screen*dot(q,screen)*.27;
  }
  let scale=select(.023+.038*r.y,(.17+.16*r.y)*(.63+.81*phase),plume);
  let offset=(cam[0].xyz*q.x+cam[1].xyz*q.y)*scale;
  return vec4f(vec3f(centre.x,y,centre.y)+offset,visibility*select(1.45,.46,plume));
}`)

/** Borrow both buffers from RiverField and the layout used for its surface. */
export function createRiverSpray(scene:Scene,source:RiverSource,
  options:RiverLayout & {lighting?:WaterLightingOptions}={}){
  const {state,foam}=source
  const {cells,grid:layout}=riverLayout(source,options)
  const grid=uniform(layout)
  const plane = new PlaneGeometry()
  const geometry = new InstancedBufferGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position', plane.attributes.position)
  geometry.setAttribute('uv', plane.attributes.uv)
  geometry.instanceCount = cells * 3
  const time = uniform(0)
  // An identity list also supports drawing directly without prepare().
  const active = new StorageBufferAttribute(Uint32Array.from({length:cells}, (_,i)=>i), 1)
  const draw = new IndirectStorageBufferAttribute(new Uint32Array([6, 3*cells, 0, 0, 0]), 1)
  geometry.setIndirect(draw)
  const count = storage(draw, 'uint').toAtomic().element(uint(1))
  const indices = storage(active, 'uint')
  const water = storage(state,'vec4').toReadOnly()
  const air = storage(foam,'vec4').toReadOnly()
  const clear = Fn(()=>{atomicStore(count, uint(0))})().compute(1).setName('Clear river spray')
  const compact = Fn(()=>{
    const i=instanceIndex
    const energy=intensity(i,water.element(i),air.element(i),grid) as Node<'float'>
    If(energy.greaterThanEqual(.018),()=>{
      const slot=atomicAdd(count,uint(3)).toVar()
      indices.element(slot.div(uint(3))).assign(i)
    })
  })().compute(cells).setName('Cull river spray')
  const at = storage(active,'uint').toReadOnly().element(instanceIndex.div(uint(3)))
  const particle = burst({
    p: positionGeometry, id: at.mul(uint(3)).add(instanceIndex.mod(uint(3))), time, cam: cameraWorldMatrix,grid,
    c: water.element(at), energy: intensity(at,water.element(at),air.element(at),grid),
  }) as Node<'vec4'>
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
  material.positionNode = particle.xyz
  material.color.setRGB(1.29, 1.39, 1.34)
  lightSpray(material,options.lighting)
  const radius = uv().sub(.5).length().mul(2)
  material.opacityNode = varying(particle.w).mul(radius.oneMinus().max(0).pow(1.35)).min(1)
  const mesh = new Mesh(geometry, material)
  mesh.name = 'River jump spray'
  mesh.frustumCulled = false
  mesh.renderOrder = 2
  scene.add(mesh)
  let disposed = false
  return {
    mesh,
    get time(){return time.value},
    /** Optional. Once enabled, call after the last physics step of every
     * frame before drawing. The compacted list is shared by reflected views. */
    prepare(renderer:WebGPURenderer,_camera:Camera) {
      if (disposed) throw Error('River spray has been disposed')
      renderer.compute([clear,compact])
    },
    update(_renderer:WebGPURenderer,t:number,{enabled=true}:{enabled?:boolean}={}) {
      if (disposed) throw Error('River spray has been disposed')
      if (!Number.isFinite(t)) throw RangeError('Invalid river time')
      mesh.visible = enabled
      time.value = t
    },
    dispose() {
      if (disposed) return
      mesh.removeFromParent()
      clear.dispose()
      compact.dispose()
      geometry.dispose()
      active.dispose()
      draw.dispose()
      material.dispose()
      disposed = true
    },
  }
}

// Keep the origin, velocity and strength from the launch instant. A
// negative strength marks a draining sheet on the back of a ledge.
const launch=wgslFn(`fn rapidLaunch(c:vec4f,roll:vec4f)->vec4f{
  let v=c.yz/max(.045,c.x);
  let crest=smoothstep(.23,.94,roll.y+.77*roll.x);
  let drain=smoothstep(.18,.85,roll.z)*smoothstep(1.,2.74,v.y);
  let power=select(crest,-drain,drain>crest);
  return vec4f(c.x+c.w+roll.x+.046*roll.y,v,power);
}`)

const parcel=wgslFn(`fn rapidParcel(id:u32,slot:u32,age:f32,start:vec4f,grid:vec4f,t:f32,eye:vec3f)->mat3x3f{
  let i=slot/6u;
  let cell=vec2f(f32(i%u32(grid.x)),f32(i/u32(grid.x)))+.5-.5*grid.xy;
  let birth=u32(round(60.*(t-age)+60.));
  let group=spraySeed(i+2399u*birth);
  let r=spraySeed(id+397u*slot+15313u*birth);
  let power=abs(start.w);
  let drain=start.w<0.;
  let mist=id==2u;
  let clot=id==0u||id==3u;
  let origin=grid.z*(cell+group.xy-.5)+.096*(r.zw-.5);
  let root=vec3f(origin.x,start.x+.005,origin.y);
  let burst=smoothstep(.14,.94,group.z);
  let spread=vec2f(group.x-.5,group.y-.5)*1.73+1.28*(r.xy-.5);
  let push=start.yz*(.26+.54*r.z)+spread;
  let lift=(.67+1.49*burst+.96*r.y)*(.52+.61*power)*select(1.17,.63,clot);
  let speed=select(vec3f(push.x,lift,push.y),vec3f(start.y*.91,-.16,start.z*.84),drain);
  let velocity=select(speed,vec3f(.52,1.64+.86*burst,.83),mist);
  let radius=select(select(.004+.008*r.w,.027+.061*r.w,clot),.16+.47*age,mist);
  // Thin unresolved mist at the source. Retain its optical mass on
  // the strongest bursts and leave the droplets at full resolution.
  let haze=select(0.,.038,group.z>.54&&!drain);
  let mass=select(select(2.26,.96,clot),haze,mist);
  let fade=smoothstep(0.,.047,age)*(1.-smoothstep(.38,.59,age));
  let drag=select(.48,3.54,mist);
  var drop=sprayFlight(root,velocity,age,drag,vec3f(.76,0.,.52),radius,mass*fade*power);
  let range=distance(eye,drop[0]);
  drop[2].x=min(drop[2].x,range*select(.009,.025,mist));
  drop[2].y*=smoothstep(.97,2.45,range);
  return drop;
}`,[flight])

// The cloud integrates unresolved spray. Hand the resolved part of the
// same trajectories to a depth-tested pass with transparent interiors.
const plume=wgslFn(`fn rapidPlume(f:mat3x3f,eye:vec3f,id:u32)->mat3x3f{
  var a=f;
  if(id!=2u){a[2].y*=smoothstep(5.8,10.,distance(f[0],eye));}
  return a;
}`)
const bead=wgslFn(`fn rapidBead(f:mat3x3f,q:vec2f,cam:mat4x4f,proj:mat4x4f,size:vec2f,
    sun:vec3f,slot:u32,id:u32)->mat3x3f{
  let delta=f[0]-cam[3].xyz;
  let z=-dot(cam[2].xyz,delta);
  let range=length(delta);
  if(z<.16||range>11.||id==2u||f[2].y<=0.){return mat3x3f();}
  let seed=spraySeed(13u*slot+id);
  let speed=f[1]-delta*(dot(f[1],cam[2].xyz)*proj[2].w/z);
  let motion=vec2f(dot(cam[0].xyz,speed),dot(cam[1].xyz,speed));
  let rate=length(motion);
  let axis=select(vec2f(0.,1.),motion/max(.001,rate),rate>.001);
  let along=cam[0].xyz*axis.x+cam[1].xyz*axis.y;
  let across=cam[0].xyz*axis.y-cam[1].xyz*axis.x;
  let pixel=2.*mix(1.,z,-proj[2].w)/(size.y*proj[1].y);
  let thread=(id==0u||id==3u)&&seed.x<.54;
  let clot=thread&&seed.x<.089;
  // 2–12 mm beads. The pixel floor broadens subpixel highlights only.
  let r=select(.001+.005*seed.y,.009+.009*seed.y,clot);
  let width=sqrt(r*r+.64*pixel*pixel);
  let span=select(width+.0014*rate,(.015+.024*seed.z)*(1.+.21*rate),thread);
  let point=f[0]+across*(width*q.x*select(1.,1.8,thread))+along*span*q.y;
  let alpha=min(1.,f[2].y)*(1.-smoothstep(6.,11.,range))*min(1.,1.65*r/width);
  let key=vec3f(dot(sun,across),dot(sun,along),saturate(dot(sun,delta/range)));
  return mat3x3f(point,vec3f(alpha,seed.w,select(0.,1.,thread)),key);
}`,[flight])
const beadPoint=wgslFn('fn beadPoint(b:mat3x3f)->vec3f{return b[0];}')
const beadData=wgslFn('fn beadData(b:mat3x3f)->vec3f{return b[1];}')
const beadKey=wgslFn('fn beadKey(b:mat3x3f)->vec3f{return b[2];}')
const beadLight=wgslFn(`fn beadLight(q:vec2f,a:vec3f,sun:vec3f)->vec4f{
  let phase=a.y*37.;
  let bend=.39*sin(4.*q.y+phase)+.17*sin(10.*q.y-phase);
  let neck=.59+.37*sin(9.*q.y+phase)+.29*sin(17.*q.y-2.*phase);
  let x=mix(q.x,(1.8*q.x+bend)/max(.08,neck),a.z);
  let d=length(vec2f(x,q.y));
  let rim=smoothstep(.26,.78,d);
  let dir=sun.xy*inverseSqrt(.014+dot(sun.xy,sun.xy));
  let side=dot(vec2f(x,q.y),dir);
  let spark=smoothstep(.02,.72,side)*rim;
  let glint=1.-smoothstep(.02,.39,length(vec2f(x,q.y)+dir*.46));
  let light=vec3f(.17,.32,.36)+vec3f(1.,.72,.37)*(.41+sun.z*sun.z)*(.14*rim+3.1*spark+1.3*glint);
  let cover=(1.-smoothstep(.73,1.,d))*(.21+.2*rim+.24*a.z+1.13*spark+.69*glint);
  return vec4f(light,saturate(cover*a.x));
}`)

export function rollerSpray(scene:Scene,source:RiverSource,layout:Vector4,waves:StorageBufferAttribute,
    high:boolean,lighting:WaterLightingOptions|undefined,sun:Node<'vec3'>){
  const slots=source.state.count*6,per=high?4:3
  const grid=uniform(layout)
  const time=uniform(0),tick=uniform(0,'uint'),elapsed=uniform(36,'uint')
  const history=new StorageBufferAttribute(slots,4)
  const indices=new StorageBufferAttribute(new Uint32Array(slots),1)
  const draw=new IndirectStorageBufferAttribute(new Uint32Array([6,0,0,0,0]),1)
  const count=storage(draw,'uint').toAtomic().element(uint(1))
  const write=storage(history,'vec4'),active=storage(indices,'uint')
  const state=storage(source.state,'vec4').toReadOnly(),roll=storage(waves,'vec4').toReadOnly()
  // Six slots per cell, staggered across the grid. On a cold start or
  // seek, prime the ring from the current water instead of stale launches.
  const age=(i:Node<'uint'>)=>tick.add(i.div(uint(6)).mul(uint(2654435761)).shiftRight(uint(16)))
    .add(i.mod(uint(6)).mul(uint(6))).mod(uint(36))
  const clear=Fn(()=>{atomicStore(count,uint(0))})().compute(1).setName('Clear rapid launches')
  const emit=Fn(()=>{
    const i=instanceIndex,j=i.div(uint(6))
    If(age(i).lessThan(elapsed),()=>{
      write.element(i).assign(launch(state.element(j),roll.element(j)))
    })
    If(write.element(i).w.abs().greaterThan(.088),()=>{
      const id=atomicAdd(count,uint(per)).toVar()
      active.element(id.div(uint(per))).assign(i)
    })
  })().compute(slots).setName('Record rapid launches')
  const noise=noiseVolume(high?80:48)
  const at=storage(indices,'uint').toReadOnly().element(instanceIndex.div(uint(per)))
  const id=instanceIndex.mod(uint(per))
  const sample=parcel({id,slot:at,age:age(at).toFloat().div(60),
    start:storage(history,'vec4').toReadOnly().element(at),grid,t:time,eye:cameraPosition}) as Node<'mat3'>
  const cell=at.div(uint(6))
  const centre=vec3(cell.mod(uint(layout.x)).toFloat().add(.5-layout.x*.5).mul(layout.z),
    0,cell.div(uint(layout.x)).toFloat().add(.5-layout.y*.5).mul(layout.z))
  const far=plume(sample,cameraPosition,id) as Node<'mat3'>
  const particles=sprayParticles(slots*per,far,texture3D(noise),centre,undefined,id.equal(uint(2)))
  particles.geometry.setIndirect(draw)
  const cloud=sprayCloud(scene,particles,high,lighting,sun,vec3(.67,.52,.36),true)
  const q=positionGeometry.xy
  const drop=bead({f:sample,q,cam:cameraWorldMatrix,proj:cameraProjectionMatrix,size:screenSize,sun,slot:at,id})
  const light=beadLight(varying(q),varying(beadData(drop) as Node<'vec3'>),varying(beadKey(drop) as Node<'vec3'>)) as Node<'vec4'>
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  material.positionNode=beadPoint(drop) as Node<'vec3'>
  material.colorNode=light.rgb
  material.opacityNode=light.a
  lightSpray(material,lighting)
  const beads=new Mesh(particles.geometry,material)
  beads.name='River beads'
  // Match the scattering pass in oblique reflection cameras.
  beads.intersectsFrustum=cloud.mesh.intersectsFrustum
  beads.renderOrder=7
  scene.add(beads)
  let previous=-1
  return {
    update(renderer:WebGPURenderer,t:number,enabled:boolean){
      beads.visible=cloud.mesh.visible=enabled
      if(!enabled){previous=-1;return}
      const frame=Math.max(0,Math.round(t*60))
      if(frame===previous)return
      tick.value=frame
      time.value=frame/60
      elapsed.value=previous<0||previous>frame?36:Math.min(36,frame-previous)
      renderer.compute([clear,emit])
      previous=frame
    },
    dispose(){
      beads.removeFromParent();material.dispose()
      cloud.dispose();noise.dispose()
      clear.dispose();emit.dispose();history.dispose();indices.dispose();draw.dispose()
    },
  }
}
