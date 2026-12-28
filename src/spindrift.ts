import {bindLighting,type WaterLightingOptions} from './lighting.js'
import {StorageBufferAttribute,Vector2,type Node,type WebGPURenderer} from 'three/webgpu'
import {Fn,float,instanceIndex,select,storage,uint,uniform,vec3,varying,vertexIndex,wgsl,wgslFn} from 'three/tsl'
import {riverLayout,type RiverLayout, type RiverSource} from './river-layout.js'

// Resolve fronts on the hydraulic grid. Suppress false signals at the edge
// of a lake at rest, where a dry neighbour's bed can sit metres above water.
const launch=wgslFn(`fn breakingFront(c:vec4f,w:vec4f,e:vec4f,s:vec4f,n:vec4f,dx:f32)->f32{
  let depths=vec4f(w.x,e.x,s.x,n.x);
  let levels=mix(vec4f(c.x+c.w),depths+vec4f(w.w,e.w,s.w,n.w),smoothstep(vec4f(.01),vec4f(.06),depths));
  let normalSpeed=vec4f(w.y,e.y,s.z,n.z)/max(depths,vec4f(.05));
  let squeeze=dot(normalSpeed,vec4f(1.,-1.,1.,-1.))*(.5/dx);
  let steep=length(levels.yw-levels.xz)*(.5/dx);
  let mobile=length(c.yz)/max(.05,c.x);
  let face=smoothstep(.14,.86,steep)*smoothstep(.07,.94,mobile);
  let jump=smoothstep(.16,1.52,squeeze);
  return jump*(.27+.73*face)*smoothstep(.025,.15,c.x);
}`)

const carry=wgslFn(`fn breakingCarry(c:vec4f,dt:f32,dx:f32,wind:vec2f,hit:f32,
 old:f32,ax:f32,az:f32)->vec2f{
  let f=abs(c.yz/max(c.x,.05)+wind)*dt/dx;
  // Positive, bounded, upwind weights even across a newly wetted rock.
  let weights=f/max(1.,f.x+f.y);
  let carried=old+dot(weights,vec2f(ax,az)-old);
  let tail=max(hit,carried*exp(-dt*.81)*smoothstep(.014,.075,c.x));
  return vec2f(hit,tail);
}`)

// Shared with procedural continuations beyond the last simulated cell.
// labels are advected horizontal coordinates in metres, energy is
// (instantaneous overturning proxy, amount of remaining air).
export const spindriftPattern=wgsl(`
fn spraySalt(i:vec2f)->f32{
  var a=fract(i.xyx*vec3f(.1161,.1093,.1073));
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
fn sprayNoise(q:vec2f)->f32{
  let i=floor(q);
  let b=fract(q);
  let f=b*b*(3.-2.*b);
  return mix(mix(spraySalt(i),spraySalt(i+vec2f(1.,0.)),f.x),
    mix(spraySalt(i+vec2f(0.,1.)),spraySalt(i+1.),f.x),f.y);
}
fn sprayLace(labels:vec2f,energy:vec2f,wind:vec2f)->vec2f{
  let axis=select(vec2f(0.,1.),wind*inverseSqrt(max(.0001,dot(wind,wind))),dot(wind,wind)>.0001);
  let q=vec2f(dot(labels,vec2f(axis.y,-axis.x)),dot(labels,axis));
  let pixel=max(length(dpdx(q)),length(dpdy(q)));
  let fine=1.-smoothstep(.014,.078,pixel);
  let medium=1.-smoothstep(.055,.27,pixel);
  if(max(energy.x,energy.y)<.002){return vec2f(0.,1.);}
  let patchiness=sprayNoise(q*vec2f(.57,.41));
  let crosswind=sprayNoise(q*vec2f(1.15,.66)+1.67*patchiness);
  let swept=q+vec2f(.43*crosswind,.67*patchiness);
  let streak=sprayNoise(swept*vec2f(4.8,.86));
  // Skip unresolved noise in the distant continuation and at grazing angles.
  var folds=.5;
  var grain=.5;
  if(medium>0.){folds=mix(.5,sprayNoise(swept*vec2f(7.1,3.4)+1.21*streak),medium);}
  if(fine>0.){grain=mix(.5,sprayNoise(q*19.6+vec2f(2.24*streak,2.71*folds)),fine);}
  let thread=1.-smoothstep(.022,.139,abs(folds+.32*(streak-.5)+.21*(grain-.5)-.55));
  let clumps=.32*patchiness+.25*streak+.21*folds+.22*grain;
  let comb=smoothstep(.47,.82,.64*streak+.36*crosswind);
  let foam=smoothstep(.51,.87,clumps+.17*thread*medium+.15*comb);
  let cap=energy.x*smoothstep(.22,.65,clumps+.16*thread*medium);
  let wake=energy.y*(.085+.78*foam+.08*comb);
  let cover=saturate(max(cap,wake));
  return vec2f(cover,.66+.52*grain+.31*crosswind+.16*energy.x);
}`)

const detail=wgslFn(`fn spindriftSurface(p:vec3f,light:vec3f,labels:vec2f,energy:vec2f,wind:vec2f,
 time:f32,amount:f32,exposure:f32,key:vec3f)->vec3f{
  let uv=mix(labels,p.xz,.21)-wind*time;
  let bubbles=sprayLace(uv,energy,wind);
  let white=mix(vec3f(.34,.48,.61),vec3f(.95,1.26,1.31)*key,saturate(exposure))*bubbles.y;
  return mix(light,white,saturate(bubbles.x*amount));
}`,[spindriftPattern])

export interface SpindriftOptions extends RiverLayout{
  lighting?:WaterLightingOptions
  /** Additional wind-driven foam drift, XZ metres per second. */
  drift?:Vector2
  sunAt?:(p:Node<'vec3'>)=>Node<'float'>
}

/** Optional breaking-wave layer. Borrow RiverField state and foam, use
 * the same layout as createRiverSurface and pass shade to its shade hook.
 * Call step once per hydraulic tick and update once before drawing. */
export function createSpindrift(source:RiverSource,options:SpindriftOptions={}){
  const {state,foam}=source
  const {width,height,dx,cells,before}=riverLayout(source,options)
  const live=bindLighting(options.lighting)
  const {drift=new Vector2(),sunAt}=options
  if(!Number.isFinite(Math.fround(drift.lengthSq())))throw RangeError('Invalid spindrift velocity')
  const dt=uniform(0),spacing=uniform(dx),wind=uniform(drift.clone())
  const a=new StorageBufferAttribute(cells,2),b=new StorageBufferAttribute(cells,2)
  const read=storage(state,'vec4').toReadOnly()
  const pass=(src:StorageBufferAttribute,dst:StorageBufferAttribute)=>{
    const i=instanceIndex,row=uint(width),col=i.mod(row)
    const w=select(col.greaterThan(uint(0)),i.sub(uint(1)),i)
    const e=select(col.lessThan(uint(width-1)),i.add(uint(1)),i)
    const s=select(i.greaterThanEqual(row),i.sub(row),i)
    const n=select(i.lessThan(uint(cells-width)),i.add(row),i)
    const history=storage(src,'vec2').toReadOnly(),out=storage(dst,'vec2')
    return Fn(()=>{
      const c=read.element(i).toVar()
      const hit=launch(c,read.element(w),read.element(e),read.element(s),read.element(n),spacing)
      const velocity=c.yz.div(c.x.max(.05)).add(wind).toVar()
      const ax=history.element(select(velocity.x.greaterThan(0),w,e)).y
      const az=history.element(select(velocity.y.greaterThan(0),s,n)).y
      out.element(i).assign(carry(c,dt,spacing,wind,hit,history.element(i).y,ax,az))
    })().compute(cells).setName('Advect breaking wave foam')
  }
  const passes=[pass(a,b),pass(b,a)]
  const time=uniform(0),amount=uniform(1),phase=uniform(0)
  const index=uint(float(vertexIndex.div(uint(width))).sub(before).clamp(0,height-1))
    .mul(uint(width)).add(vertexIndex.mod(uint(width)))
  const energy=varying(select(phase.greaterThan(.5),storage(b,'vec2').toReadOnly().element(index),
    storage(a,'vec2').toReadOnly().element(index)))
  const labels=varying(storage(foam,'vec4').toReadOnly().element(index).yz)
  let owner:WebGPURenderer|undefined,disposed=false
  return {
    foam:amount,
    get time(){return time.value},
    get field(){return phase.value?b:a},
    step(renderer:WebGPURenderer,seconds:number){
      if(disposed)throw Error('Spindrift disposed')
      if(!Number.isFinite(seconds)||seconds<0||seconds>.05)throw RangeError('Invalid spindrift step')
      if(!renderer.hasInitialized())throw Error('Initialize renderer before spindrift')
      if(owner&&owner!==renderer)throw Error('Spindrift belongs to another renderer')
      if(seconds===0&&owner)return
      dt.value=seconds
      renderer.compute(passes[phase.value])
      phase.value=1-phase.value
      owner=renderer
    },
    update(_renderer:WebGPURenderer,seconds:number,{foam=1}:{foam?:number}={}){
      if(disposed)throw Error('Spindrift disposed')
      if(!Number.isFinite(seconds)||!Number.isFinite(foam)||foam<0)throw RangeError('Invalid spindrift controls')
      time.value=seconds
      amount.value=foam
    },
    shade(p:Node<'vec3'>,light:Node<'vec3'>){
      return detail(p,light,labels,energy,wind,time,live?amount.mul(live.foam):amount,sunAt?.(p)??float(1),live?.key??vec3(1)) as Node<'vec3'>
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const node of passes)node.dispose()
      a.dispose();b.dispose()
    },
  }
}
