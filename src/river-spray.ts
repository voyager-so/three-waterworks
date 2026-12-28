import { type Camera,
  InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, PlaneGeometry,
  type Node, type Scene, StorageBufferAttribute, IndirectStorageBufferAttribute, type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, If, atomicAdd, atomicStore, cameraWorldMatrix, instanceIndex, positionGeometry, storage, uint, uniform, uv, varying, wgslFn,
} from 'three/tsl'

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
