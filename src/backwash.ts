import { StorageBufferAttribute, type Node, type WebGPURenderer } from 'three/webgpu'
import { Fn, instanceIndex, storage, uniform, wgsl, wgslFn } from 'three/tsl'

const retain=wgslFn(`fn backwashStep(previous:vec4f,c:vec4f,dt:f32,drying:f32)->vec4f{
  let depth=max(0.,c.x);
  let moisture=smoothstep(.001,.016,depth);
  if(dt==0.){return vec4f(max(moisture,previous.x),previous.yz,depth);}
  let recede=max(0.,sqrt(previous.x)-drying);
  let damp=max(moisture,recede*recede);
  let speed=length(c.yz)/max(.025,depth);
  let change=(depth-previous.w)/dt;
  let incoming=max(smoothstep(.09,1.6,speed),smoothstep(.016,.23,change));
  let shallows=smoothstep(.004,.04,depth)*(1.-smoothstep(.06,.35,depth));
  let fresh=max(incoming*shallows,previous.y*exp(-dt*(.97+4.*smoothstep(.1,.4,depth))));
  // Foam deposits on the bed as a thin film drains. An arriving sheet
  // picks that residue back up. Neither tracer feeds the hydraulic solve.
  let draining=smoothstep(.005,.048,-change)*smoothstep(.003,.027,previous.w);
  let deposit=max(fresh*.62,.88*draining)*(1.-smoothstep(.025,.08,depth));
  let trace=max(deposit,previous.z*exp(-dt*(.74+4.*smoothstep(.04,.18,depth))));
  return vec4f(damp,fresh,trace,depth);
}`)

/** Fixed bed. Borrow RiverField.state and step at the hydraulic cadence.
 * Film stores dampness, fresh aeration, deposited foam and previous depth.
 * A first zero step seeds previous depth without generating a false bore. */
export function createBackwash(state:StorageBufferAttribute,{drySeconds=5.1}:{drySeconds?:number}={}){
  if(state.itemSize!==4||!(state.array instanceof Float32Array)||!Number.isSafeInteger(state.count)||state.count<1)
    throw RangeError('Expected a nonempty river state of float32 vec4 cells')
  if(!Number.isFinite(drySeconds)||drySeconds<=0)throw RangeError('Invalid drying time')
  const film=new StorageBufferAttribute(state.count,4)
  const history=storage(film,'vec4'),water=storage(state,'vec4').toReadOnly()
  const seconds=uniform(0),drying=uniform(0)
  const pass=Fn(()=>{
    const old=history.element(instanceIndex)
    old.assign(retain(old,water.element(instanceIndex),seconds,drying))
  })().compute(state.count).setName('Deposit backwash')
  let disposed=false,time=0,owner:WebGPURenderer|undefined
  return {
    film,
    get time(){return time},
    step(renderer:WebGPURenderer,dt:number){
      if(disposed)throw Error('Backwash disposed')
      if(!Number.isFinite(dt)||dt<0)throw RangeError('Invalid backwash interval')
      if(!renderer.hasInitialized())throw Error('Initialize the renderer before depositing foam')
      if(owner&&owner!==renderer)throw Error('Backwash belongs to another renderer')
      seconds.value=owner?Math.min(dt,120):0
      drying.value=Math.min(1,dt/drySeconds)
      renderer.compute(pass)
      time+=seconds.value
      owner=renderer
    },
    dispose(){
      if(disposed)return
      disposed=true
      pass.dispose()
      film.dispose()
    },
  }
}

const noise=wgsl(`
fn swashHash(q:vec2f)->f32{
  var a=fract(q.xyx*vec3f(.1093,.1173,.1031));
  a+=dot(a,a.yzx+31.73);
  return fract((a.x+a.y)*a.z);
}
fn swashNoise(q:vec2f)->f32{
  let i=floor(q);
  let b=fract(q);
  let f=b*b*(3.-2.*b);
  return mix(mix(swashHash(i),swashHash(i+vec2f(1.,0.)),f.x),
    mix(swashHash(i+vec2f(0.,1.)),swashHash(i+1.),f.x),f.y);
}`)

const lace=wgslFn(`fn backwashLace(p:vec2f,film:vec4f,labels:vec2f)->vec3f{
  let h=film.w;
  // Pin the residue as the water drains. Bound label travel near the dry
  // cutoff to prevent the solver's coordinate reset from snapping the lace.
  let drift=labels-p;
  let q=p+(.45*smoothstep(.014,.16,h)/(1.+1.7*length(drift)))*drift;
  let pixel=max(length(dpdx(q)),length(dpdy(q)));
  let fine=1.-smoothstep(.008,.053,pixel);
  if(h>.42||max(film.y,film.z)<.002){return vec3f(0.,1.,.018);}
  let patchiness=swashNoise(q*1.48);
  let warp=vec2f(swashNoise(q*3.13),swashNoise(q*2.91+8.24))-.5;
  let uv=q+.088*warp;
  // Rafts of bubbles collect on broken strands. As the view recedes,
  // replace subpixel voids and stipple with their mean coverage.
  let pore=swashNoise(uv*12.8);
  let grain=swashNoise(uv*32.4+.47*pore);
  let bead=swashNoise(q*57.8+warp*2.3+.39*grain);
  let split=swashNoise(uv*4.2+1.23*warp);
  let dist=abs(split+.43*(pore-.5)+.19*(grain-.5)*fine-.51);
  let thread=1.-smoothstep(.008,.068+.31*pixel,dist);
  let mesh=mix(.18,thread,1.-smoothstep(.03,.13,pixel));
  let jitter=.012*(pore-.5)+.015*(patchiness-.5)+fine*.009*(grain-.5);
  let cut=clamp(.018+jitter,.008,.028);
  let broken=patchiness*.46+.36*pore+.18*split;
  // Keep the main band narrower than its local water depth. Below
  // the cutoff only disconnected islands should survive on the sand.
  let seam=1.-smoothstep(.0006,.004+.017*broken,abs(h-cut));
  let retreat=smoothstep(.03,.68,film.z);
  let advancing=smoothstep(.06,.78,film.y);
  let strength=max(retreat,advancing)*(1.-smoothstep(.16,.34,h));
  let cluster=smoothstep(.35,.76,broken+.06*seam);
  let network=max(.86*mesh,.63*seam);
  let density=saturate(.13+.55*cluster+.32*network);
  let air=.58*grain+.42*bead;
  let stipple=smoothstep(.62,.82,air+.43*density);
  let opacity=mix(smoothstep(.05,.91,density),stipple,fine);
  let islands=.82*smoothstep(.53,.83,broken+.23*(pore-.5));
  let cover=strength*max(islands,network)*(.12+.88*opacity)*(.38+.62*cluster);
  return vec3f(cover,.92+fine*(.4*bead+.27*grain-.33)+.16*seam,mix(.018,cut,strength));
}`,[noise])

/** Evaluate at fragment world XZ. Interpolate the film and material
 * coordinates from the same cell centres as the water mesh. Returns foam
 * coverage, relative brightness and the shallow-water cutoff in metres. */
export function backwashLace(p:Node<'vec2'>,film:Node<'vec4'>,labels:Node<'vec2'>){
  return lace({p,film,labels}) as Node<'vec3'>
}
