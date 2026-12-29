import type {Shoaling} from './shoaling.js'
import {shoalNode} from './shoal-node.js'
import { HullPressure, hullKernel, type HullSections } from './ocean/hull-pressure.js'
import type { Matrix4 } from 'three/webgpu'
import { RotorSource, rotorForcing } from './ocean/rotor-source.js'
import type { DownwashFootprint, RotorState } from './ocean/downwash.js'
import {WakeSlots,type BoatInput} from './fleet.js'
import { StorageBufferAttribute, Vector2, Vector4, type Node, type WebGPURenderer } from 'three/webgpu'
import { Fn, instanceIndex, select, storage, uint, uniform, vec2, wgsl, wgslFn } from 'three/tsl'
import { createWakeWindow } from './wake-window.js'
import { seedFoam, carryFoam, transportTerms } from './foam-history.js'
import { orbitalWGSL, type WaterStyle } from './waves.js'

export interface BoatState {
  x: number; z: number; vx: number; vz: number
  /** Immersion of the +X and -X bow shoulders, each in [0,1], with +Z
   * forward along the velocity. Defaults to full contact on both sides. */
  bowLoad?:readonly [number,number]
}
export interface Rock { x: number; z: number; radius: number }

// A cascade replaces the analytic inflow. Submit its localized deposit
// before each solver tick, including ticks caught up in the same frame.
export const packetInflows=new WeakMap<InteractionField,(renderer:WebGPURenderer,t:number)=>void>()

const WIDTH = 64
const HZ = 60
const SHORE_BAND = 2.5
const IMPULSE_CAPACITY = 16

// A staggered finite difference grid avoids the checkerboarding of a centred
// gradient followed by a centred divergence. A cell owns its +x and +z fluxes.
// The source and destination stay separate throughout each dispatch.
const wake=wgsl(`fn wakeForcing(p:vec2f,boat:vec4f,hullScale:f32,load:vec2f)->vec3f{
  var v=vec2f(0.);
  var foam=0.;
  // Displace fluid outwards along the bow shoulders, then feed a narrower
  // pair of propeller jets behind the stern. All distances in metres.
  let rel = (p - boat.xy) / hullScale;
  if (dot(rel,rel) < 24. && dot(boat.zw,boat.zw) > 0.01) {
    let speed = length(boat.zw);
    let power = smoothstep(0.1, 5., speed);
    let fwd = boat.zw / speed;
    let side = vec2f(-fwd.y, fwd.x);
    let boatP = vec2f(dot(rel,fwd), dot(rel,side));
    let x = boatP.x;
    let y = boatP.y;
    let beam = abs(y);
    let shoulder = beam - clamp(0.8-0.28*x, 0.26, 0.8);
    // Reduce bow pressure and aeration together as a shoulder lifts.
    // Behind the step the propeller jets are independent of bow trim.
    let contact=mix(load.x,load.y,smoothstep(-.24,.24,y));
    let bow = contact*exp(-1.65*(x-1.15)*(x-1.15) - 7.5*shoulder*shoulder);
    let jets = exp(-1.35*(x+2.38)*(x+2.38) - 8.*(beam-0.31)*(beam-0.31));
    let chine = mix(1.,contact,smoothstep(-1.2,.54,x))*exp(-0.26*x*x - 13.*(shoulder-0.18)*(shoulder-0.18));
    let kick = (bow*11.5 + jets*3.6) * clamp(4.*y,-1.,1.);
    v += power * inverseSqrt(hullScale) * (side*kick + fwd*(4.5*bow - 6.8*jets));
    // Large hulls dwell longer over a cell. Compensate before clamping
    // so the shoulders retain a falloff even under overlapping tracks.
    let shoulderAir=1.-.68*smoothstep(.57,1.29,beam);
    foam += power * (jets*8. + (chine*3.2 + bow*3.)*shoulderAir) / max(1.,hullScale);
  }

  return vec3f(v,foam);
}`)

// Independent splash and paddle queues share the same handling of stale
// events. Rebase at dispatch so queued world positions follow window shifts.
function consume(queue:Vector4[],value:Vector4,origin?:Vector2){
  const x=origin?.x??0,z=origin?.y??0
  while(queue.length){
    const event=queue.shift()!
    if(Math.max(Math.abs(event.x-x),Math.abs(event.y-z))<=32){
      value.set(event.x-x,event.y-z,event.z,event.w)
      return
    }
  }
  value.set(0,0,0,0)
}

const momentumKernel = (style: WaterStyle,capacity:number,rotor:boolean,pressure?:HullPressure,shoaling?:Shoaling) => wgslFn(`
fn waterMomentum(i: u32, n: u32, grid: vec4f, cell: vec4f, east: vec4f, north: vec4f,
  shore: f32, rockE: f32, rockN: f32, hit: vec4f, paddle: vec4f, source: vec4f, t: f32, hullScale: f32,
  ${Array.from({length:capacity},(_,j)=>`boat${j}:vec4f,load${j}:vec2f`).join(",")}${rotor?",washBox:vec4f,jet:vec4f":""}${pressure?.parameters??""}${shoaling?",incident:vec3f":""}) -> vec4f {
  let coord = vec2u(i % n, i / n);
  if (shore < 0.0 || any(coord == vec2u(0u)) || any(coord == vec2u(n-1u))) {
    return vec4f(0.);
  }
  let p = vec2f(coord) * grid.x - vec2f(32.);
  let dt = grid.y;
  let ratio = grid.z;
  let absorb = smoothstep(26., 32., max(abs(p.x), abs(p.y)));
  let drag = exp(-dt * (0.56 + 5.0 * absorb));
  var v = cell.yz - 9.81 * ratio * (vec2f(east.x, north.x) - cell.xx);
  var h = cell.x;
  var foam = cell.w;

  ${Array.from({length:capacity},(_,j)=>j===0&&pressure?pressure.forcing:`let forcing${j}=wakeForcing(p,boat${j},hullScale,load${j});
  v+=dt*forcing${j}.xy;
  foam+=dt*forcing${j}.z;`).join('\n  ')}

  ${rotor?`let wash=rotorForcing(p,grid.x,washBox,jet,t);
  v+=dt*wash.xy;
  foam+=dt*wash.z;`:''}

  // A falling sheet deposits horizontal momentum at the plunge line.
  // Force the velocity, not height, so the displacement redistributes water.
  // Distinct temporal frequencies break the symmetry along the span.
  if (source.w > 0.) {
    let d = p-source.xy;
    let width = source.z;
    if(abs(d.x)<width+1.5 && abs(d.y)<3.5){
      let spread=1.-smoothstep(width*.76,width+.38,abs(d.x));
      let dz=d.y-.22*sin(2.7*d.x+3.1*t)-.12*cos(5.45*d.x-2.12*t);
      let intensity=spread*exp(-dz*dz*1.6)*source.w;
      let pulse=1.+.36*sin(4.7*d.x+6.8*t)+.28*sin(2.24*d.x-10.7*t);
      let side=clamp(d.x/width,-1.,1.)+.54*cos(d.x*3.2-t*7.);
      v+=dt*intensity*pulse*vec2f(1.8*side,2.+3.6*dz);
      foam+=dt*intensity*5.5*pulse;
    }
  }

  // Paddle impulse at staggered face centres. The continuity pass
  // differentiates these fluxes into a depression and a forward ridge.
  // A shared face leaves and enters adjacent cells with opposite signs.
  if(any(paddle.zw!=vec2f(0.))){
    let radius=max(.85,2.15*grid.x);
    let d=(p-paddle.xy)/radius;
    if(dot(d,d)<1.65){
      let halfStep=.5*grid.x/radius;
      let de=d+vec2f(halfStep,0.);
      let dn=d+vec2f(0.,halfStep);
      let q=max(vec3f(0.),1.-vec3f(dot(de,de),dot(dn,dn),dot(d,d)));
      let basis=q*q*q;
      v+=1.45*paddle.zw*basis.xy;
      foam+=.72*length(paddle.zw)*basis.z;
    }
  }

  // A Mexican hat impulse displaces water without adding a net volume
  // in the infinite-plane limit.
  if (hit.z > 0.) {
    let q = dot(p-hit.xy,p-hit.xy)*2.8;
    let strength = hit.z * exp(-q);
    h += 0.67 * strength * (1.-q);
    foam += 1.6 * strength;
  }

  // An analytic swell is not part of the finite difference grid. Scatter
  // its incoming normal velocity into local reflected waves, then generate
  // whitewater from the incident energy and independent wake impacts.
  ${shoaling?"foam+=dt*2.2*incident.z*grid.w;":""}
  if (shore < 2.0) {
    var orbital = vec2f(0.);
    ${shoaling?"orbital=incident.xy;":orbitalWGSL(style)}
    orbital *= grid.w;
    let gradient = vec2f(rockE,rockN) - vec2f(shore);
    let normal = gradient / max(0.001, length(gradient));
    let impact = max(0., -dot(orbital,normal));
    let spray = 0.75 + 0.25*sin(p.x*4.1 + t*2.7)*sin(p.y*3.8 - t*2.1);
    let surge = min(4., length(v)*2.4) + 13.*impact*impact + 1.5*dot(orbital,orbital);
    let band = exp(-2.4*shore)*(1.-smoothstep(1.6,2.,shore));
    foam += dt * band * spray * surge;
    v += dt * band * normal * (3.4*impact);
  }

  // Shut each solid face on both sides of the interface. A wall reflects
  // pressure, while the outer six metres absorb incident waves.
  v = select(vec2f(0.), v, vec2f(rockE,rockN) >= vec2f(0.));
  return vec4f(clamp(h*drag, -0.95, 0.95), clamp(v*drag,vec2f(-2.),vec2f(2.)), min(1.,foam));
}
`,[wake,...(rotor?[rotorForcing]:[]),...(pressure?[hullKernel]:[])])

const continuityKernel = (moving:boolean) => wgslFn(`
fn waterContinuity(i: u32, n: u32, grid: vec4f, cell: vec4f, east: vec4f, north: vec4f,
  west: vec4f, south: vec4f, shore: f32, t: f32${moving?", origin:vec2f":""}) -> vec4f {
  let coord = vec2u(i % n, i / n);
  if (shore < 0.0 || any(coord == vec2u(0u)) || any(coord == vec2u(n-1u))) {
    return vec4f(0.);
  }
${transportTerms(moving)}  let upwind = select(vec2f(east.w,north.w), vec2f(west.w,south.w), v > vec2f(0.));
  var foam = cell.w + dot(abs(v)*ratio, upwind-cell.ww);
  foam += birth;
  foam *= exp(-dt * (0.44 + 0.18*sin(t+0.8*p.x)*cos(p.y)));
  return vec4f(clamp(h,-0.95,0.95),cell.yz,clamp(foam,0.,1.));
}
`)

/**
 * Local wake, impact and whitewater simulation for a 64 m square centred on
 * the origin. This is linearised shallow water at a constant 0.9 m effective
 * depth. It models perturbations to an underlying ocean, not bathymetry.
 *
 * field[i + j * size] = (height, east velocity, north velocity, foam).
 * Sample x,z = origin + (i,j) * 64/(size-1) - 32. Heights are in metres, velocities
 * in m/s, and foam in [0,1]. Bind the attribute read-only from materials.
 */
class InteractionField {
  readonly size: number
  /** World XZ of the patch centre. Borrow these uniforms read-only. */
  readonly origin
  /** Continuous presentation centre, only present in moving mode. */
  readonly focus
  private readonly window?:ReturnType<typeof createWakeWindow>
  readonly field: StorageBufferAttribute
  private readonly scratch: StorageBufferAttribute
  /** Signed distance to the closest rock in metres, truncated to 2.5 m outside. */
  readonly distance: StorageBufferAttribute
  /** Optional GPU history per cell. Channels are fresh foam fraction,
   * X/Z material displacement (m), and suspended air fraction. */
  readonly foamHistory?: StorageBufferAttribute
  private readonly foamScratch?: StorageBufferAttribute
  private readonly dt: number
  private readonly slots:WakeSlots
  private readonly pressure?:HullPressure
  private readonly rotor?:RotorSource
  private readonly hullScale = uniform(1)
  private readonly source = uniform(new Vector4(0,0,1,0))
  private readonly impact = uniform(new Vector4(0,0,0,0))
  private readonly clock = uniform(0)
  private readonly passes: ReturnType<typeof makePasses>
  private readonly paddle = uniform(new Vector4(0,0,0,0))
  private readonly strokes: Vector4[] = []
  private readonly queue: Vector4[] = []
  private pending = 0
  private disposed = false

  constructor({size=256,style='reef',swellScale=1,hullCapacity=1,foamHistory=false,moving=false,downwash=false,pressureHull,shoaling}:InteractionFieldOptions) {
    if(shoaling&&moving)throw RangeError("Shoaling requires a stationary interaction field")
    this.slots=new WakeSlots(hullCapacity)
    if (!Number.isFinite(swellScale)||swellScale<0||swellScale>2) throw new RangeError(`swellScale=${swellScale} must be in [0,2]`)
    if (!Number.isInteger(size) || size < 32 || size > 1024) {
      throw new RangeError(`Interaction field size=${size} must be an integer in [32,1024]`)
    }
    this.size = size
    const dx = WIDTH / (size - 1)
    // Enforce sqrt(gH) * dt / dx <= 0.60 < 1/sqrt(2) and
    // (|vx|+|vz|) * dt / dx < 1 for the upwind foam pass.
    if(pressureHull)this.pressure=new HullPressure(pressureHull,dx)
    this.dt = 1 / (HZ * Math.ceil(5 / (HZ * dx)))
    this.field = new StorageBufferAttribute(size*size, 4)
    this.scratch = new StorageBufferAttribute(size*size, 4)
    this.distance = new StorageBufferAttribute(size*size, 1)
    this.distance.array.fill(SHORE_BAND)
    if(foamHistory){
      this.foamHistory=new StorageBufferAttribute(size*size,4)
      this.foamScratch=new StorageBufferAttribute(size*size,4)
    }
    if(moving)this.window=createWakeWindow(size,this.field,this.scratch,this.foamHistory,this.foamScratch)
    this.origin=this.window?.origin??uniform(new Vector2())
    this.focus=this.window?.focus
    if(downwash)this.rotor=new RotorSource()
    this.passes = makePasses(style, size, new Vector4(dx,this.dt,this.dt/dx,swellScale),
      this.field, this.scratch, this.distance, this.slots, this.impact, this.paddle, this.source, this.clock, this.hullScale,
      this.foamHistory,this.foamScratch,this.window?.origin,this.rotor,this.pressure,swellScale===0?undefined:shoaling)
  }

  /** Supply slot zero's rigid world transform before stepping. Null releases
   * the source. Sample the unperturbed sea to avoid self-excitation. */
  setPressureHull(matrix:Matrix4|null,{elevation}:{elevation?:(x:number,z:number)=>number}={}){
    this.ensureLive()
    if(!this.pressure)throw Error('Enable pressureHull at construction')
    this.pressure.set(matrix,elevation)
  }

  /** World XZ and facing XZ for the contact mask, borrowed read-only. */
  get pressureContact(){return this.pressure?.contact}

  /** Seconds advanced by completed solver ticks. */
  get time(){return this.clock.value}

  get moving(){return !!this.window}

  /** Last simulated world-space footprint. Pass to sampleDownwash for spray. */
  get downwash():Readonly<DownwashFootprint>|null{return this.rotor?.current??null}

  /** Supply the frame-end hub pose before step, or null to release the water. */
  setDownwash(state:RotorState|null){
    this.ensureLive()
    if(!this.rotor)throw Error('Enable downwash when creating the interaction field')
    this.rotor.set(state)
  }

  /** Track a world-space target before stepping. Returns true only when the
   * grid shifted. Existing cells stay at their original world positions. */
  follow(renderer:WebGPURenderer,x:number,z:number):boolean{
    this.ensureLive()
    if(!this.window)throw Error('Enable moving to follow a wake target')
    return this.window.follow(renderer,x,z)
  }

  /** Scale the default 4.8 m long, 1.6 m wide wake footprint uniformly.
   * Does not resize the interactive grid or any graphical hull. */
  setHullScale(scale:number){
    this.ensureLive()
    if(!Number.isFinite(scale)||scale<.25||scale>5)throw RangeError('Expected a hull scale in [.25,5]')
    this.hullScale.value=scale
  }

  /** Drive a finite falling sheet along X, with downstream current toward +Z.
   * Width is the full span. Set intensity to zero to stop the forcing. */
  setInflow(x:number,z:number,width:number,intensity:number){
    this.ensureLive()
    if(this.window)throw Error('Moving wake windows do not support inflow')
    if(![x,z,width,intensity].every(Number.isFinite)||width<=0||intensity<0||intensity>2)
      throw new RangeError('Invalid inflow')
    packetInflows.delete(this)
    this.source.value.set(x,z,width*.5,intensity)
  }

  /** Replace all static obstacles, including any previous waterline. Only the narrow band around each
   * circle requires distance calculations. A negative distance means solid. */
  setRocks(rocks:readonly Rock[],{waterline}:{waterline?:Float32Array}={}):void{
    this.ensureLive()
    if(this.window)throw Error('Moving wake windows do not support rocks or waterlines')
    for (const [i,{x,z,radius}] of rocks.entries()) {
      if (![x,z,radius].every(Number.isFinite) || radius <= 0)
        throw new RangeError(`rocks[${i}] has x=${x}, z=${z}, radius=${radius}. Expected finite coordinates and finite radius > 0`)
    }
    const data = this.distance.array
    if(waterline){
      if(waterline.length!==data.length)
        throw RangeError(`waterline.length=${waterline.length} must equal ${data.length} with one finite distance per cell`)
      const invalid=waterline.findIndex(value=>!Number.isFinite(value))
      if(invalid>=0)throw RangeError(`waterline[${invalid}]=${waterline[invalid]} must be a finite distance`)
      data.set(waterline)
    }else data.fill(SHORE_BAND)
    const dx = WIDTH / (this.size - 1)
    for (const {x,z,radius} of rocks) {
      const bound = radius + SHORE_BAND
      const left = Math.max(0, Math.floor((x - bound + 32) / dx))
      const top = Math.max(0, Math.floor((z - bound + 32) / dx))
      const right = Math.min(this.size-1, Math.ceil((x + bound + 32) / dx))
      const bottom = Math.min(this.size-1, Math.ceil((z + bound + 32) / dx))
      for (let j=top; j<=bottom; j++) {
        for (let i=left; i<=right; i++) {
          const k = j*this.size+i
          data[k] = Math.min(data[k], Math.hypot(i*dx-32-x,j*dx-32-z) - radius)
        }
      }
    }
    this.distance.needsUpdate = true
  }

  /** Signed obstacle distance in metres at world XZ. Positive is water.
   * Outside the interaction grid the result is null. No GPU readback. */
  shoreDistanceAt(x:number,z:number):number|null{
    this.ensureLive()
    if(!Number.isFinite(x)||!Number.isFinite(z))throw RangeError('Invalid shoreline query')
    const centre=this.origin.value
    const u=x-centre.x,v=z-centre.y
    if(Math.max(Math.abs(u),Math.abs(v))>WIDTH/2)return null
    const n=this.size,a=this.distance.array
    const gx=(u/WIDTH+.5)*(n-1),gz=(v/WIDTH+.5)*(n-1)
    const i=Math.min(n-2,Math.floor(gx)),j=Math.min(n-2,Math.floor(gz))
    const k=i+j*n,tx=gx-i,tz=gz-j
    return (a[k]*(1-tx)+a[k+1]*tx)*(1-tz)+(a[k+n]*(1-tx)+a[k+n+1]*tx)*tz
  }

  /** Queue one impact per simulation tick. Keep only the most recent 16
   * impacts if the input device runs faster than the simulation. */
  splash(x: number, z: number, strength = 1): void {
    this.ensureLive()
    if (![x,z,strength].every(Number.isFinite)) throw new RangeError('Invalid splash')
    if (strength <= 0 || (!this.window && (Math.abs(x) > 32 || Math.abs(z) > 32))) return
    if (this.queue.length === IMPULSE_CAPACITY) this.queue.shift()
    this.queue.push(new Vector4(x,z,Math.min(2,strength),0))
  }

  /** Push water along the given world XZ direction. Magnitude is ignored.
   * The 16-entry queue delivers one impulse per tick alongside any splash. */
  stroke(x:number,z:number,dx:number,dz:number,strength=1):void{
    this.ensureLive()
    if(![x,z,dx,dz,strength].every(Number.isFinite))throw RangeError('Invalid paddle stroke')
    const scale=Math.max(Math.abs(dx),Math.abs(dz))
    if(scale===0||strength<=0||(!this.window&&Math.max(Math.abs(x),Math.abs(z))>32))return
    // Scaling first handles very small and very large finite directions.
    const u=dx/scale,v=dz/scale,k=Math.min(2,strength)/Math.hypot(u,v)
    if(this.strokes.length===IMPULSE_CAPACITY)this.strokes.shift()
    this.strokes.push(new Vector4(x,z,k*u,k*v))
  }

  /** Advance using elapsed seconds. Clamp catch-up to 50 ms per call after a
   * suspended tab. Call after renderer.init() and before rendering the scene. */
  step(renderer:WebGPURenderer,dt:number,{boat=null}:InteractionStepInputs={}):void{
    this.ensureLive()
    if (!Number.isFinite(dt) || dt < 0) throw new RangeError('Invalid simulation delta')
    this.slots.validate(boat)
    this.window?.check(renderer)
    const elapsed = Math.min(dt,0.05)
    this.pending += elapsed
    while (this.pending + 1e-10 >= this.dt) {
      this.pending -= this.dt
      const back=dt>0 && dt<=.05?Math.max(0,this.pending/elapsed):0
      this.slots.sample(boat,back)
      if(this.window){
        // Interpolate in world space first. Never translate the slot history
        // or queued hits in-place when the camera crosses a grid threshold.
        const o=this.origin.value
        for(const {value:v} of this.slots.uniforms){
          v.x-=o.x
          v.y-=o.y
          if(Math.max(Math.abs(v.x),Math.abs(v.y))>60)v.set(0,0,0,0)
        }
      }
      consume(this.queue,this.impact.value,this.window?.origin.value)
      consume(this.strokes,this.paddle.value,this.window?.origin.value)
      this.clock.value += this.dt
      this.pressure?.sample(back,this.window?.origin.value)
      this.rotor?.sample(back,this.clock.value,this.window?.origin.value)
      packetInflows.get(this)?.(renderer,this.clock.value)
      renderer.compute(this.passes)
    }
    this.slots.finish(boat)
    this.pressure?.finish()
    this.rotor?.finish()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    packetInflows.delete(this)
    this.window?.dispose()
    for (const pass of this.passes) pass.dispose()
    this.field.dispose()
    this.scratch.dispose()
    this.distance.dispose()
    this.foamHistory?.dispose()
    this.foamScratch?.dispose()
    this.queue.length = 0
    this.strokes.length = 0
  }

  private ensureLive(): void {
    if (this.disposed) throw new Error('InteractionField has been disposed')
  }
}

export type { InteractionField }

export interface InteractionFieldOptions {
  size?:number
  style?:WaterStyle
  swellScale?:number
  hullCapacity?:number
  foamHistory?:boolean
  moving?:boolean
  downwash?:boolean
  pressureHull?:HullSections
  shoaling?:Shoaling
}

export interface InteractionStepInputs {boat?:BoatInput}

export function createInteractionField(options:InteractionFieldOptions={}):InteractionField{
  return new InteractionField(options)
}

function makePasses(style: WaterStyle, size: number, params: Vector4, field: StorageBufferAttribute,
  scratch: StorageBufferAttribute, distance: StorageBufferAttribute,
  slots: WakeSlots, hit: InteractionField['impact'], paddle: InteractionField['paddle'], source: InteractionField['source'], time: InteractionField['clock'],
  hullScale: InteractionField['hullScale'], history?:StorageBufferAttribute, air?:StorageBufferAttribute,
  origin?:InteractionField['origin'], rotor?:RotorSource,pressure?:HullPressure,shoaling?:Shoaling) {
  const continuity=continuityKernel(!!origin)
  const transport=history?carryFoam(!!origin):undefined
  const offset=origin?[origin]:[]
  const labels=history && storage(history,'vec4')
  const bubbles=air && storage(air,'vec4')
  const momentum = momentumKernel(style,slots.capacity,!!rotor,pressure,shoaling)
  const forcing=[...slots.uniforms.flatMap((slot,j)=>[slot,slots.loads[j]]),...(rotor?[rotor.bounds,rotor.jet]:[]),...(pressure?.uniforms??[])]
  const src = storage(field, 'vec4')
  const tmp = storage(scratch, 'vec4')
  const sdf = storage(distance, 'float').toReadOnly()
  const grid = uniform(params)
  const count = size * size
  const n = uint(size)
  const i = instanceIndex
  // Edge invocations also read the stencil before entering the WGSL function.
  const e = select(i.lessThan(uint(count-1)),i.add(uint(1)),i)
  const w = select(i.greaterThan(uint(0)),i.sub(uint(1)),i)
  const north = select(i.lessThan(uint(count-size)),i.add(n),i)
  const south = select(i.greaterThanEqual(n),i.sub(n),i)
  const orbit=shoaling&&shoalNode(shoaling,style,true)
  const updateVelocity = Fn(() => {
    const incident=orbit?[orbit(vec2(i.mod(n),i.div(n)).mul(grid.x).sub(32),time,sdf.element(i))]:[]
    const value=momentum(i, n, grid, src.element(i), src.element(e), src.element(north),
      sdf.element(i), sdf.element(e), sdf.element(north), hit, paddle, source, time, hullScale,...forcing,...incident)
    if(labels && bubbles){
      const update=(value as Node<'vec4'>).toVar()
      tmp.element(i).assign(update)
      bubbles.element(i).assign(seedFoam(labels.element(i),src.element(i).w,update.w))
    }else tmp.element(i).assign(value)
  })().compute(count).setName('Water momentum')
  const updateHeight = Fn(() => {
    const cell=tmp.element(i),west=tmp.element(w),back=tmp.element(south)
    src.element(i).assign(continuity(i,n,grid,cell,tmp.element(e),tmp.element(north),west,back,sdf.element(i),time,...offset))
    if(labels && bubbles && transport){
      labels.element(i).assign(transport(i,n,grid,sdf.element(i),time,cell,west,back,
        bubbles.element(i),bubbles.element(w),bubbles.element(e),bubbles.element(south),bubbles.element(north),...offset))
    }
  })().compute(count).setName('Water continuity')
  return [updateVelocity, updateHeight]
}
