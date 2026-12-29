import {StorageBufferAttribute,Vector4,type Node,type Object3D,type WebGPURenderer} from 'three/webgpu'
import {Fn,float,instanceIndex,select,storage,texture,uint,uniform,vec2,vec3,wgsl,wgslFn} from 'three/tsl'
import type {WaterLightingOptions} from '../lighting.js'
import {meshBed} from '../mesh-bed.js'
import {createRiverState} from '../river-solver.js'
import {createWetness} from '../wetness.js'
import {createRiverQueries,type RiverQueryPoint} from '../river-query.js'
import {createWaveBands,type SeaState} from '../spectral/bands.js'
import {coastLevel,levelBoundary,type CoastLevel} from './level.js'
import {spectrum} from '../waves.js'

type Bands=ReturnType<typeof createWaveBands>

export function displacement(waves:Bands,p:Node<'vec2'>,spacing?:Node<'float'>){
  const bands=waves.bands.map(({shape,length,size})=>{
    const lod=spacing?spacing.mul(size/length).max(1).log2():float(0)
    return texture(shape,p.div(length).add(.5/size)).level(lod).xyz
  })
  return bands[0].add(bands[1]).add(bands[2])
}

/** Static triangles or bed elevation in metres, relative to sea level. */
export type CoastTerrain=Object3D|((x:number,z:number)=>number)

export interface CoastOptions {
  /** Open perimeter stage in metres. Omit for the original deep-water forcing. */
  level?:CoastLevel
  /** Square simulation width in whole metres, 64–192. */
  span?:number
  /** Supply a sea state or borrow an existing Bluewater waves object. */
  spectrum?:SeaState|Bands
  /** Refine and overturn plunging fronts on high, full and ultra. Off by default. */
  barrel?:boolean
  /** Tumbling bores, carried bubbles and porous ground above sea level.
   * For open beaches on medium and higher tiers, without a level boundary. */
  shorebreak?:boolean
  lighting?:WaterLightingOptions
  quality?:'full'|'ultra'|'high'|'medium'|'low'
  /** Local wind at ten metres in m/s. Drives short waves independently of swell height. */
  windSpeed?:number
  /** Radians from +X toward +Z. */
  direction?:number
  /** Relative incident wave height, 0 to 1.5. */
  swellScale?:number
}

// Stretch the long components into a narrower, longer-period groundswell.
// The forcing layer and the exterior vertices share this exact function.
// xyzw = stage, horizontal velocity, reserved.
export function incident(direction:number,swell:number){
  return wgsl(`fn coastSea(p:vec2f,t:f32)->vec4f{
    var q=vec3f(0.);
    ${spectrum.map(({kx,kz,phase,amplitude},i)=>{
      const a=direction+(Math.atan2(kz,kx)-1.08)*(i<3?.46:1)
      const k=Math.hypot(kx,kz)/(i<3?1.75:1.2)
      const omega=Math.sqrt(9.81*k*Math.tanh(k*3.2))
      const gain=swell*amplitude*(i<3?1.86:1)
      return `{
        let d=vec2f(${Math.cos(a)},${Math.sin(a)});
        let s=sin(dot(p,d)*${k}-t*${omega}+${phase});
        q+=${gain.toPrecision(10)}*(s+.12*(2.*s*s-1.))*vec3f(1.,d*${omega/(3.2*k)});
      }`
    }).join('\n')}
    return vec4f(q*smoothstep(0.,.55,t),0.);
  }`)
}

// Hydrostatic reconstruction with a local Lax-Friedrichs flux. Truncate
// both columns at the higher bed before computing the pressure difference.
const flux=wgsl(`
fn coastFlow(c:vec4f)->vec2f{return c.yz/max(.002,c.x);}
fn coastFlux(c:vec4f,b:vec4f,n:vec2f)->vec3f{
  let u=coastFlow(c);
  let v=coastFlow(b);
  let left=max(0.,c.x+min(0.,c.w-b.w));
  let right=max(0.,b.x+min(0.,b.w-c.w));
  let a=dot(u,n);
  let d=dot(v,n);
  let r=max(abs(a)+sqrt(9.81*left),abs(d)+sqrt(9.81*right));
  return vec3f(1.,u)*(.5*left*(a+r))+vec3f(1.,v)*(.5*right*(d-r))
    +vec3f(0.,n*(2.4525*(right*right-left*left)));
}`)

export function coastField(terrain:CoastTerrain,{level,shorebreak=false,quality='high',span=64,spectrum:source,
    windSpeed=source&&!('bands' in source)?source.windSpeed??10:7.5,
    direction=source?(('bands' in source?undefined:source.direction)??.7):Math.PI/2,swellScale:swell=1}:CoastOptions={}){
  if(!Number.isFinite(windSpeed)||windSpeed<0||!Number.isFinite(direction)||!(swell>=0&&swell<=1.5)||!['high','medium','full','ultra','low'].includes(quality))
    throw RangeError('Invalid coastal sea state')
  if(!Number.isInteger(span)||span<64||span>192)throw RangeError('Invalid coast span')
  const drive=level===undefined?undefined:coastLevel(level)
  const beach=shorebreak&&!drive&&quality!=='low'
  const datum=uniform(drive?.value??0),midpoint=uniform(datum.value)
  const half=span/2,size=span*(quality==='low'?3:5)+1,dx=span/(size-1),count=size*size
  const grid={width:size,height:size,dx}
  const bed=typeof terrain==='function'?
    Float32Array.from({length:count},(_,i)=>terrain(i%size*dx-half,Math.floor(i/size)*dx-half)):
    meshBed(terrain,{...grid,fallback:-40})
  for(let i=0;i<count;i++){
    if(!Number.isFinite(bed[i]))throw RangeError('Invalid coastal bed')
    bed[i]=Math.max(-3.2,bed[i])
  }
  const owned=source&&!('bands' in source)?createWaveBands({...source,direction}):undefined
  const waves=source&&'bands' in source?source:owned
  const sea=incident(direction,swell)
  const buffer=()=>new StorageBufferAttribute(count,4)
  const state=buffer(),temp=buffer(),air=buffer(),scratch=buffer()
  state.array.set(createRiverState(bed,datum.value))
  const wet=createWetness(state,{drySeconds:13})
  const queries=createRiverQueries(state,grid)
  const tick=uniform(0),hit=uniform(new Vector4())
  const incoming=waves?`vec3f(forcing.y,forcing.y*vec2f(${Math.cos(direction)},${Math.sin(direction)})*sqrt(9.81/3.2))`:'coastSea(p,t).xyz'
  const solve=wgslFn(`fn coastStep(i:u32,t:f32,hit:vec4f,forcing:vec3f,datum:f32,
    c:vec4f,w:vec4f,e:vec4f,s:vec4f,n:vec4f)->vec4f{
    let p=vec2f(f32(i%${size}u),f32(i/${size}u))*${dx}-${half.toFixed(1)};
    let depth=-c.w;
    ${drive?levelBoundary(size,incoming):`let edge=smoothstep(${(half-6).toFixed(1)},${half.toFixed(1)},max(abs(p.x),abs(p.y)))*smoothstep(.2,2.,depth);
    let weight=max(edge,smoothstep(1.95,3.19,depth));`}
    var q=vec3f(0.);
    if(weight<1.){
      let outflow=coastFlux(c,w,vec2f(-1.,0.))+coastFlux(c,e,vec2f(1.,0.))
        +coastFlux(c,s,vec2f(0.,-1.))+coastFlux(c,n,vec2f(0.,1.));
      q=c.xyz-${1/(120*dx)}*outflow;
      let drag=1.+.000055*length(q.yz)/pow(max(q.x,.002),2.3333);
      let delta=p-hit.xy;
      q=vec3f(q.x,q.yz/drag+q.x*hit.z*delta*exp(-2.5*dot(delta,delta)));
      ${beach?`// Infiltration through exposed shingle removes water and its
      // momentum together. Bound the sink by the available column.
      let shingle=smoothstep(.006,.19,c.w)*(1.-smoothstep(.31,.62,q.x));
      let soak=shingle*(.097/120.)/max(.001,q.x);
      let friction=.0031*shingle*length(q.yz)/max(.024,q.x);
      q=vec3f(q.x,q.yz/(1.+friction))*(1.-soak);`:''}
    }
    if(weight>0.){
      let wave=${incoming};
      let h=max(0.,depth+wave.x);
      // Force discharge about mean depth to avoid pumping the
      // positive wave-height/velocity covariance into the beach.
      q=mix(q,vec3f(h,select(vec2f(0.),depth*wave.yz,h>.01)),weight*weight);
    }
    // Bound both terms of the 2D CFL sum below dx/dt, including
    // impulsive forcing at dry fronts. Only extreme impacts hit the caps.
    let h=clamp(q.x,0.,5.5);
    let scale=min(1.,4.4*h/max(.0001,length(q.yz)));
    return vec4f(h,q.yz*select(0.,scale,h>.002),c.w);
  }`,[flux,sea])
  const carry=wgslFn(`fn coastAir(c:vec4f,w:vec4f,e:vec4f,s:vec4f,n:vec4f,
    a:vec4f,x:vec4f,z:vec4f${beach?',otherX:vec2f,otherZ:vec2f':''})->vec4f{
    let v=coastFlow(c);
    let ratio=abs(v)*${1/(120*dx)};
    let old=a+ratio.x*(x-a)+ratio.y*(z-a);
    let strain=(coastFlow(w).x-coastFlow(e).x+coastFlow(s).y-coastFlow(n).y)*${.5/dx};
    let speed=length(v);
    let froude=speed*inverseSqrt(9.81*max(.08,c.x));
    let bore=smoothstep(.55,2.7,strain)*smoothstep(.14,.53,froude);
    let wall=max(max(w.w,e.w),max(s.w,n.w))-c.w;
    let impact=smoothstep(.23,.84,wall)*smoothstep(.38,1.4,speed)*smoothstep(.1,2.,strain);
    let source=max(bore,impact)*smoothstep(.012,.074,c.x);
    let roller=max(old.w*.977,source);
    // Retain a second, slower wake behind a translating jump. A fraction
    // of the bubbles sticks to the exposed bed as the sheet drains.
    let live=smoothstep(.001,.009,c.x);
    let wake=max(old.x*.995,a.x*.989);
    // A moving tongue of water can entrain bubbles even when it is
    // too thin to launch a roller. Still shallows stay clear.
    let uphill=dot(v,vec2f(e.w-w.w,n.w-s.w))*${.5/dx};
    let rim=smoothstep(.018,.14,uphill)*(1.-smoothstep(.03,.089,c.x));
    let bubbles=mix(a.x*.992,mix(wake,1.,max(roller*.14,rim*.054)),live);
    ${beach?`
    // A leaky integrator pins pores in steady flow. Keep full material
    // displacement until the raft drains. Clear water releases strain
    // independently in each column, with no timed UV reset.
    let loaded=smoothstep(.008,.12,bubbles)*live;
    // At a bore, diffuse only the excess stretch between neighbouring
    // labels. The symmetric stencil leaves uniform translation intact.
    let sx=length(x.yz-otherX);
    let sz=length(z.yz-otherZ);
    let relax=.142*smoothstep(.31,.93,max(sx,sz));
    let spread=x.yz+otherX+z.yz+otherZ-4.*a.yz;
    let drift=(old.yz+v/120.+relax*spread)*mix(.988,1.,loaded);`:`
    let drift=(old.yz+v/120.)*.994;`}
    return vec4f(bubbles,drift,roller*live);
  }`,[flux])
  function pass(src:StorageBufferAttribute,dst:StorageBufferAttribute,
    prev:StorageBufferAttribute,next:StorageBufferAttribute,offset:number){
    const water=storage(src,'vec4').toReadOnly(),foam=storage(prev,'vec4').toReadOnly()
    const out=storage(dst,'vec4'),froth=storage(next,'vec4')
    const i=instanceIndex,row=uint(size),j=i.mod(row)
    const w=select(j.greaterThan(0),i.sub(uint(1)),i),e=select(j.lessThan(uint(size-1)),i.add(uint(1)),i)
    const s=select(i.greaterThanEqual(row),i.sub(row),i),n=select(i.lessThan(uint(count-size)),i.add(row),i)
    return Fn(()=>{
      const c=water.element(i).toVar()
      const cells=[c,water.element(w),water.element(e),water.element(s),water.element(n)]
      const point=vec2(j.toFloat(),i.div(row).toFloat()).mul(dx).sub(half)
      const forcing=waves?displacement(waves,point):vec3(0)
      out.element(i).assign(solve(i,tick.add(offset),hit,forcing,offset?midpoint:datum,...cells))
      const u=select(c.y.greaterThan(0),w,e),v=select(c.z.greaterThan(0),s,n)
      const opposite=beach?[foam.element(select(c.y.greaterThan(0),e,w)).yz,foam.element(select(c.z.greaterThan(0),n,s)).yz]:[]
      froth.element(i).assign(carry(...cells,foam.element(i),foam.element(u),foam.element(v),...opposite))
    })().compute(count).setName('Coast transport')
  }
  const passes=[pass(state,temp,air,scratch,-1/120),pass(temp,state,scratch,air,0)]
  let pending=0,frames=0,disposed=false,owner:WebGPURenderer|undefined
  function check(renderer:WebGPURenderer){
    if(disposed)throw Error('Coast disposed')
    if(!renderer.hasInitialized()||owner&&renderer!==owner)throw Error('Expected same initialized renderer')
    owner=renderer
  }
  return {
    size,dx,half,waves,sea,state,air,windSpeed,direction,wetness:wet.wetness,tick,shorebreak:beach,
    datum,
    setLevel(source:CoastLevel){
      if(disposed)throw Error('Coast disposed')
      if(!drive)throw Error('Initialize coast with a level before changing it')
      drive.setLevel(source)
    },
    sample(renderer:WebGPURenderer,points:readonly RiverQueryPoint[]){
      check(renderer)
      return queries.sample(renderer,points)
    },
    splash(x:number,z:number,strength=1){
      if(disposed)throw Error('Coast disposed')
      if(![x,z,strength].every(Number.isFinite))throw RangeError('Invalid coast splash')
      hit.value.set(x,z,Math.min(2,Math.max(0,strength)),0)
    },
    step(renderer:WebGPURenderer,dt:number,afterTick?:(renderer:WebGPURenderer)=>void){
      if(!Number.isFinite(dt)||dt<0)throw RangeError('Invalid coast interval')
      check(renderer)
      pending+=Math.min(.05,dt)
      while(pending+1e-10>=1/60){
        if(drive){
          const next=drive.advance((frames+1)/60)
          midpoint.value=(datum.value+next)*.5
          datum.value=next
        }
        tick.value=++frames/60
        waves?.update(renderer,tick.value)
        renderer.compute(passes)
        wet.step(renderer,1/60)
        afterTick?.(renderer)
        hit.value.z=0
        pending-=1/60
      }
    },
    dispose(){
      if(disposed)return
      disposed=true
      owned?.dispose();wet.dispose();queries.dispose()
      for(const resource of [...passes,state,temp,air,scratch])resource.dispose()
    },
  }
}
export type CoastField=ReturnType<typeof coastField>
