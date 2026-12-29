import { StorageBufferAttribute, Vector3, Vector4, type Node, type WebGPURenderer } from 'three/webgpu'
import { Fn, If, instanceIndex, select, storage, uint, uniform, vec2, wgsl, wgslFn } from 'three/tsl'
import { aperture, RIVER_DEFAULTS, riverTimeStep, type RiverOptions, type RiverState } from './river-solver.js'

const velocity=wgsl(`
fn waterVelocity(c:vec4f)->vec2f {
  return c.yz/max(c.x,.0001);
}`)

const face=wgsl(`
fn discharge(c:vec4f,d:vec4f,n:vec2f)->vec3f {
  let h=max(0.,c.x+min(0.,c.w-d.w));
  let k=max(0.,d.x+min(0.,d.w-c.w));
  let u=waterVelocity(c);
  let v=waterVelocity(d);
  let a=dot(u,n);
  let b=dot(v,n);
  let speed=max(abs(a)+sqrt(9.81*h),abs(b)+sqrt(9.81*k));
  let pressure=2.4525*(k*k-h*h);
  return (.5*(a+speed)*h)*vec3f(1.,u)+(.5*(b-speed)*k)*vec3f(1.,v)+vec3f(0.,n*pressure);
}`,[velocity])

// Both cells at a face must compute exactly the same overlap. The pair
// is (upstream, downstream), with 1 for unimpeded flow across a face.
const sluiceGap=wgslFn(`fn riverGap(i:u32,nx:u32,gate:vec3f)->vec2f{
  let col=f32(i%nx);
  let row=i/nx;
  let gap=max(0.,min(col+1.,gate.z)-max(col,gate.y));
  return select(vec2f(1.),vec2f(gap),vec2u(row,row+1u)==vec2u(u32(gate.x)));
}`)

// Upstream mode 0 reflects and 1 prescribes a stage. Downstream mode
// 0 transmits, 1 prescribes a stage and 2 reflects.
const transport=wgslFn(`
fn riverStep(i:u32, grid:vec4f, edge:vec4f, speed:f32, hit:vec4f,
    c:vec4f,w:vec4f,e:vec4f,s:vec4f,n:vec4f,gap:vec2f)->vec4f {
  let nx=u32(grid.x);
  let flipX=c*vec4f(1.,-1.,1.,1.);
  let flipZ=c*vec4f(1.,1.,-1.,1.);
  let west=select(w,flipX,i%nx==0u);
  let east=select(e,flipX,i%nx==nx-1u);
  var up=s;
  var down=n;
  if(i<nx){
    let h=max(0.,edge.x-c.w);
    up=select(flipZ,vec4f(h,0.,speed*h,c.w),edge.y>0.);
  }
  if(i>=nx*(u32(grid.y)-1u)){
    let h=max(0.,edge.z-c.w);
    down=select(c,vec4f(h,waterVelocity(c)*h,c.w),edge.w==1.);
    if(edge.w==2.){down=flipZ;}
  }
  // Exact after ghost reconstruction. A dry centre alone may be inundated.
  if(max(c.x,max(max(west.x,east.x),max(up.x,down.x)))==0.){return vec4f(0.,0.,0.,c.w);}
  // Blend complete reconstructed fluxes, never the input water depths.
  // A reflected face contributes normal momentum but zero mass flux.
  var entering=discharge(c,up,vec2f(0.,-1.));
  var leaving=discharge(c,down,vec2f(0.,1.));
  if(gap.x<1.||gap.y<1.){
    let v=waterVelocity(c).y;
    let speedZ=abs(v)+sqrt(9.81*c.x);
    let wall=c.x*v;
    entering=mix(vec3f(0.,0.,wall*(speedZ-v)),entering,gap.x);
    leaving=mix(vec3f(0.,0.,wall*(speedZ+v)),leaving,gap.y);
  }
  let flux=discharge(c,west,vec2f(-1.,0.))+discharge(c,east,vec2f(1.,0.))+entering+leaving;
  let q=c.xyz-grid.z*flux;
  if(q.x<=.0001){return vec4f(max(q.x,0.),0.,0.,c.w);}
  let drag=1.+grid.w*length(q.yz)/pow(q.x,7./3.);
  var momentum=q.yz/drag;
  if(hit.z>0.){
    // Apply only a radial momentum impulse. Leave the cell depth intact.
    let pos=(vec2f(f32(i%nx),f32(i/nx))+.5-grid.xy*.5)/(120.*grid.z);
    let delta=pos-hit.xy;
    momentum+=delta*(hit.z*q.x*exp(-dot(delta,delta)*2.5));
  }
  return vec4f(q.x,momentum,c.w);
}`,[face])

// Upwind transport of foam and material coordinates. Restoring the coordinates
// slowly prevents accumulated distortion when a cell sits in an eddy.
const inactive=wgslFn(`fn dryLabels(i:u32,grid:vec4f)->vec4f{
  let nx=u32(grid.x);
  let pos=(vec2f(f32(i%nx),f32(i/nx))+.5-grid.xy*.5)/(120.*grid.z);
  return vec4f(0.,pos,0.);
}`)

const whitewater=wgslFn(`
fn riverFoam(i:u32, grid:vec4f, c:vec4f,w:vec4f,e:vec4f,s:vec4f,n:vec4f,
    a:vec4f,ax:vec4f,az:vec4f,gap:vec2f)->vec4f {
  let nx=u32(grid.x);
  let pos=(vec2f(f32(i%nx),f32(i/nx))+.5-grid.xy*.5)/(120.*grid.z);
  let u=waterVelocity(c);
  let f=u*grid.z;
  // Extrapolate labels at incoming boundaries. Reusing the edge label
  // here would freeze it and smear patterns over the first few metres.
  let stepZ=vec2f(0.,1./(120.*grid.z));
  let before=select(mix(a,az,gap.x),vec4f(0.,a.yz-stepZ,0.),i<nx);
  let after=select(mix(a,az,gap.y),vec4f(0.,a.yz+stepZ,0.),i>=nx*(u32(grid.y)-1u));
  let carried=a+abs(f.x)*(ax-a)+abs(f.y)*(select(after,before,f.y>0.)-a);
  let dx=waterVelocity(e)-waterVelocity(w);
  let reflected=vec2f(u.x,-u.y);
  let dz=mix(reflected,waterVelocity(n),gap.y)-mix(reflected,waterVelocity(s),gap.x);
  let inv=60.*grid.z;
  let compression=max(0.,-(dx.x+dz.y)*inv);
  let curl=abs(dx.y-dz.x)*inv;
  let froude=length(u)*inverseSqrt(9.81*max(.1,c.x));
  let churn=smoothstep(.55,3.8,compression+.35*curl)*smoothstep(.22,.86,froude);
  let energy=max(churn,carried.w*.971);
  let coverage=mix(carried.x*.993,1.,energy*.069)*smoothstep(.008,.06,c.x);
  return vec4f(saturate(coverage),mix(carried.yz,pos,.00416),energy);
}`,[velocity])

function createPass(input:StorageBufferAttribute,output:StorageBufferAttribute,
  foam:StorageBufferAttribute,next:StorageBufferAttribute,options:RiverOptions,
  controls:ReturnType<typeof boundaryControls>){
  const {width,height,dx,manning}=options
  const cells=width*height
  const src=storage(input,'vec4').toReadOnly(), dst=storage(output,'vec4')
  const air=storage(foam,'vec4').toReadOnly(), bubbles=storage(next,'vec4')
  const grid=uniform(new Vector4(width,height,1/(120*dx),9.81*manning*manning/120))
  const i=instanceIndex, row=uint(width), col=i.mod(row)
  const w=select(col.greaterThan(uint(0)),i.sub(uint(1)),i)
  const e=select(col.lessThan(uint(width-1)),i.add(uint(1)),i)
  const s=select(i.greaterThanEqual(row),i.sub(row),i)
  const n=select(i.lessThan(uint(cells-width)),i.add(row),i)
  return Fn(()=>{
    const c=src.element(i).toVar()
    const west=src.element(w).toVar(), east=src.element(e).toVar()
    const south=src.element(s).toVar(), north=src.element(n).toVar()
    // No per-face resources when no barrier is configured.
    const gap=controls.gate?(sluiceGap(i,row,controls.gate) as Node<'vec2'>).toVar():vec2(1)
    dst.element(i).assign(transport(i,grid,controls.edge,controls.speed,controls.hit,
      c,west,east,south,north,gap))
    If(c.x.lessThan(.008),()=>{
      bubbles.element(i).assign(inactive(i,grid))
    }).Else(()=>{
      // The upwind sign is the sign of momentum for every wet cell.
      bubbles.element(i).assign(whitewater(i,grid,c,west,east,south,north,air.element(i),
        air.element(select(c.y.greaterThan(0),w,e)),air.element(select(c.z.greaterThan(0),s,n)),gap))
    })
  })().compute(cells).setName('River transport')
}

function boundaryControls({inletStage,inletSpeed,outletStage,outletClosed,sluice,width,height,dx}:RiverOptions){
  const initial=sluice===undefined?null:aperture(width,height,dx,sluice)
  return {
    width,height,
    gate:initial?uniform(new Vector3(initial.row,initial.left,initial.right)):null,
    edge:uniform(new Vector4(inletStage??0,Number(inletStage!==undefined),
      outletStage??0,outletClosed?2:Number(outletStage!==undefined))),
    speed:uniform(inletSpeed),
    hit:uniform(new Vector4(0,0,0,0)),
  }
}

// Surfaces may render a modified stage while sharing the same tracer.
// Observe the hydraulic state after each tick, including skipped draws.
type Tick=(renderer:WebGPURenderer,frame:number)=>void
const clocks=new WeakMap<StorageBufferAttribute,{state:StorageBufferAttribute;listeners:Set<Tick>}>()
export function riverClock(foam:StorageBufferAttribute){return clocks.get(foam)}

/** Advance a finite volume grid in pairs of 1/120 s steps so consumers
 * can bind stable buffers. The caller must maintain a stable CFL regime. */
class RiverField {
  readonly state:StorageBufferAttribute
  readonly foam:StorageBufferAttribute
  private readonly scratch:StorageBufferAttribute
  private readonly air:StorageBufferAttribute
  private readonly controls:ReturnType<typeof boundaryControls>
  private readonly passes:ReturnType<typeof createPass>[]
  private readonly inletBed:number
  readonly width:number
  readonly height:number
  readonly dx:number
  private readonly listeners=new Set<Tick>()
  private ticks=0
  private pending=0
  private disposed=false

  constructor(initial:RiverState,options:Partial<RiverOptions>={}){
    const config={...RIVER_DEFAULTS,...options}
    const {width,height,dx,manning,inletStage,inletSpeed,outletStage}=config
    const count=width*height
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||
        count>2048*2048||initial.length!==4*count)throw RangeError('Invalid river grid size')
    if(![dx,manning,inletStage??0,inletSpeed,outletStage??0].every(Number.isFinite)||dx<=0||manning<0)
      throw RangeError('Invalid river parameters')
    if(!initial.every((v,i)=>Number.isFinite(v)&&(i%4!==0||v>=0))||riverTimeStep(initial,config)<1/120)
      throw RangeError('Invalid or unstable initial state')
    let minimum=Infinity
    for(let i=0;i<width;i++)minimum=Math.min(minimum,initial[4*i+3])
    this.inletBed=minimum
    this.width=width
    this.height=height
    this.dx=dx
    this.controls=boundaryControls(config)
    this.state=new StorageBufferAttribute(count,4)
    this.state.array.set(initial)
    this.scratch=new StorageBufferAttribute(count,4)
    this.foam=new StorageBufferAttribute(count,4)
    this.air=new StorageBufferAttribute(count,4)
    for(let i=0;i<count;i++){
      this.foam.array[4*i+1]=(i%width+.5-width/2)*dx
      this.foam.array[4*i+2]=(Math.floor(i/width)+.5-height/2)*dx
    }
    clocks.set(this.foam,{state:this.state,listeners:this.listeners})
    this.passes=[
      createPass(this.state,this.scratch,this.foam,this.air,config,this.controls),
      createPass(this.scratch,this.state,this.air,this.foam,config,this.controls),
    ]
  }

  /** Move the open interval in metres without modifying any cell state.
   * A closed barrier has equal endpoints. Configure sluice at construction. */
  setSluice(left:number,right:number){
    if(this.disposed)throw Error('River has been disposed')
    const {gate,width,height}=this.controls
    if(!gate)throw Error('No sluice configured')
    const next=aperture(width,height,this.dx,{row:gate.value.x,left,right})
    gate.value.set(next.row,next.left,next.right)
  }

  setInlet(stage:number|undefined,speed:number){
    if(this.disposed)throw Error('River has been disposed')
    if(!Number.isFinite(stage??0)||!Number.isFinite(speed))throw RangeError('Invalid inlet')
    // Reject a boundary that by itself exceeds the time step budget.
    if(stage!==undefined && Math.abs(speed)+2*Math.sqrt(9.81*Math.max(0,stage-this.inletBed))>this.dx*120)
      throw RangeError('Unstable inlet')
    this.controls.edge.value.x=stage??0
    this.controls.edge.value.y=Number(stage!==undefined)
    this.controls.speed.value=speed
  }

  /** Last tap wins until the next pair of substeps. Strength is capped at 2. */
  splash(x:number,z:number,strength=1){
    if(this.disposed)throw Error('River has been disposed')
    if(![x,z,strength].every(Number.isFinite))throw RangeError('Invalid tap')
    this.controls.hit.value.set(x,z,Math.max(0,Math.min(2,strength)),0)
  }

  /** Seconds advanced by completed solver ticks. */
  get time(){return this.ticks/60}

  step(renderer:WebGPURenderer,dt:number){
    if(this.disposed)throw Error('River has been disposed')
    if(!Number.isFinite(dt)||dt<0)throw RangeError('Invalid river time step')
    this.pending+=Math.min(dt,.05)
    while(this.pending+1e-10>=1/60){
      renderer.compute(this.passes)
      this.controls.hit.value.z=0
      this.pending-=1/60
      this.ticks++
      for(const notify of this.listeners)notify(renderer,this.ticks)
    }
  }

  dispose(){
    if(this.disposed)return
    this.disposed=true
    clocks.delete(this.foam)
    this.listeners.clear()
    for(const pass of this.passes)pass.dispose()
    for(const buffer of [this.state,this.foam,this.scratch,this.air])buffer.dispose()
  }
}

export type { RiverField }

export function createRiverField(initial:RiverState,options:Partial<RiverOptions>={}):RiverField{
  return new RiverField(initial,options)
}
