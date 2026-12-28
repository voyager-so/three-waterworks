import { StorageBufferAttribute, Vector2, type WebGPURenderer } from 'three/webgpu'
import { Fn, float, instanceIndex, select, storage, uint, uniform, wgslFn } from 'three/tsl'
import type { InteractionField } from './interaction.js'

// No base-wave sample here. The staggered velocity grid contains only
// interactions. Backward differences recover the diagonal strain rates at
// the centre. The mixed derivative is a centred approximation to shear.
const emit=wgslFn(`fn wakeEmission(
  i:u32,n:u32,stepData:vec2f,distanceToLand:f32,fresh:f32,
  c:vec4f,w:vec4f,e:vec4f,s:vec4f,b:vec4f,
  old:vec4f,xm:vec4f,xp:vec4f,zm:vec4f,zp:vec4f
)->vec4f{
  let coord=vec2u(i%n,i/n);
  if(distanceToLand<0.||any(coord==vec2u(0u))||any(coord==vec2u(n-1u))){
    return vec4f(0.);
  }
  let dt=stepData.x;
  let invDx=stepData.y;
  let v=.5*(c.yz+vec2f(w.y,s.z));
  let diagonal=c.yz-vec2f(w.y,s.z);
  let shear=.25*(b.y-s.y+e.z-w.z);
  let strain=invDx*sqrt(dot(diagonal,diagonal)+2.*shear*shear);
  let activeFlow=smoothstep(.066,1.16,length(v));
  let agitation=smoothstep(.14,1.95,strain);
  // A tap arrives first as displaced height and foam, before gravity
  // generates velocity. Old, motionless surface foam cannot sustain light.
  let impulse=smoothstep(.025,.22,abs(c.x))*smoothstep(.028,.49,c.w);
  let spray=smoothstep(.028,.66,max(fresh,c.w*max(agitation,activeFlow)));
  let source=saturate(max(impulse,spray)+.72*agitation+.52*activeFlow);

  // Upwind transport of both timescales at 24% of local velocity.
  // At 1024², |vx|+|vz|<=4 m/s and dt<=.05, the Courant sum is <.77.
  let f=.24*dt*invDx*v;
  let flow=old.yz+abs(f.x)*(select(xp.yz,xm.yz,f.x>0.)-old.yz)
    +abs(f.y)*(select(zp.yz,zm.yz,f.y>0.)-old.yz);
  // Exact relaxation for a constant drive over the interval. Preserve
  // a rapid pearl-white flash and a dim, slower trail as separate channels.
  let rates=vec2f(4.82,.78)+source*vec2f(37.,10.5);
  let value=saturate(mix(vec2f(source),flow,exp(-dt*rates)));
  let intensity=value.x+.57*value.y*(1.-value.x);
  return vec4f(intensity,value,source);
}`)

/** Bioluminescence for a stationary 64 m interaction patch. Call after
 * InteractionField.step with the same elapsed seconds. Light is a stable
 * read-only vec4 per grid site (intensity, flash, afterglow, excitation). */
export function createPlankton(field:InteractionField){
  if(field.moving)throw RangeError('Plankton requires a stationary interaction grid')
  const size=field.size,count=size*size
  const light=new StorageBufferAttribute(count,4),scratch=new StorageBufferAttribute(count,4)
  const info=uniform(new Vector2(0,(size-1)/64))
  const state=storage(field.field,'vec4').toReadOnly()
  const shore=storage(field.distance,'float').toReadOnly()
  const fresh=field.foamHistory?storage(field.foamHistory,'vec4').toReadOnly():null
  const previous=storage(light,'vec4').toReadOnly()
  const i=instanceIndex,n=uint(size)
  // Guard all reads, including boundary invocations cleared inside WGSL.
  const w=select(i.greaterThan(uint(0)),i.sub(uint(1)),i)
  const e=select(i.lessThan(uint(count-1)),i.add(uint(1)),i)
  const s=select(i.greaterThanEqual(n),i.sub(n),i)
  const b=select(i.lessThan(uint(count-size)),i.add(n),i)
  const evolve=Fn(()=>{
    storage(scratch,'vec4').element(i).assign(emit(
      i,n,info,shore.element(i),fresh?fresh.element(i).x:float(0),
      state.element(i),state.element(w),state.element(e),state.element(s),state.element(b),
      previous.element(i),previous.element(w),previous.element(e),previous.element(s),previous.element(b)))
  })().compute(count).setName('Stimulate and advect plankton')
  const publish=Fn(()=>{
    storage(light,'vec4').element(i).assign(storage(scratch,'vec4').toReadOnly().element(i))
  })().compute(count).setName('Publish plankton light')
  const passes=[evolve,publish]
  let owner:WebGPURenderer|undefined,disposed=false,time=0
  return {
    light,
    get time(){return time},
    step(renderer:WebGPURenderer,dt:number){
      if(disposed)throw Error('Plankton disposed')
      if(!Number.isFinite(dt)||dt<0)throw RangeError('Invalid plankton interval')
      if(dt===0)return
      if(!renderer.hasInitialized())throw Error('Initialize renderer before updating plankton')
      if(owner&&owner!==renderer)throw Error('Plankton belongs to another renderer')
      owner=renderer
      info.value.x=Math.min(.05,dt)
      renderer.compute(passes)
      time+=info.value.x
    },
    dispose(){
      if(disposed)return
      disposed=true
      evolve.dispose()
      publish.dispose()
      light.dispose()
      scratch.dispose()
    },
  }
}
