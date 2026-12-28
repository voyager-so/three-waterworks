import {Vector4,type MeshBasicNodeMaterial,type Node} from 'three/webgpu'
import {floor,fract,mix,positionWorld,storage,texture,uint,uniform,varying,vec2,vec3,wgslFn} from 'three/tsl'
import type {InteractionField} from '../src/interaction'
import {frothTexture} from '../src/spectral/froth'
import {foamStructure} from '../src/detail/foam-structure'

// Short breaking waves at the shoulders, below the solver's useful
// resolution. Distances are in metres in the hull's horizontal frame.
// The pressure field still carries the longer waves around turns.
const ridge=wgslFn(`fn shoulder(p:vec3f,boat:vec4f,drive:f32,scale:f32)->vec3f{
  let r=(p.xz-boat.xy)/scale;
  let aft=3.12-dot(r,boat.zw);
  let side=abs(dot(r,vec2f(boat.w,-boat.z)));
  let crest=side-.17-.37*aft;
  let band=.22+.048*max(0.,aft);
  let phase=crest/band;
  let envelope=drive*smoothstep(-.2,1.3,aft)*(1.-smoothstep(4.,14.,aft));
  let peak=envelope*exp(-phase*phase);
  let trough=envelope*exp(-.55*(phase+1.7)*(phase+1.7));
  // Bank water against the advancing waterline. Taper both ends
  // where the stem and transom lift clear of the surface.
  let beam=.18+.76*smoothstep(0.,3.,aft)-.28*smoothstep(4.,6.6,aft);
  let edge=side-beam;
  let runup=drive*smoothstep(-.3,.7,aft)*(1.-smoothstep(5.,7.,aft))*exp(-6.*edge*edge);
  return vec3f(.105*peak-.043*trough+.14*runup,max(peak,.85*runup),aft);
}`)

const wash=wgslFn(`fn propWash(rgb:vec3f,p:vec3f,wave:vec3f,mass:f32,amount:f32,t:f32,scale:f32,
    noise:texture_2d<f32>,smp:sampler,cells:texture_2d<f32>,linear:sampler)->vec3f{
  let q=p.xz-vec2f(.16,.095)*t;
  let dx=dpdx(q);
  let dy=dpdy(q);
  let n=cross(dpdy(p),dpdx(p));
  let sun=abs(dot(n,vec3f(-.6,.64,-.48)))/max(length(n),1.e-8);
  let trail=smoothstep(4.,7.,wave.z);
  let spent=smoothstep(8.,18.,wave.z);
  let load=amount*(mass*mix(.82,1.72,trail)*(1.-.37*spent)+.81*wave.y);
  if(load<.008){return rgb;}
  // Drift the large eddies much more slowly than their disintegrating
  // edges. Filter the bubble populations separately at grazing angles.
  let swirl=textureSampleGrad(noise,smp,q*.128,dx*.128,dy*.128).rg-.5;
  let eddy=textureSampleGrad(noise,smp,q*.58+.13*swirl+t*.017,dx*.58,dy*.58).rg-.5;
  let warp=q+.32*swirl+.076*eddy;
  let uv=warp*(.57/scale);
  let holes=textureSampleGrad(cells,linear,uv,dx*(.57/scale),dy*(.57/scale));
  let rims=textureSampleGrad(cells,linear,uv+.0024,dx*(.57/scale),dy*(.57/scale));
  let fine=textureSampleGrad(cells,linear,warp*.71,dx*.71,dy*.71);
  let air=dot(holes.rg,vec2f(.57,.35))+dot(fine.rg,vec2f(.27,.21));
  let grain=.54-holes.b+.53*(holes.a-.26);
  let lift=.42*swirl.x+.4*eddy.y+.34*grain;
  let signal=.78*sqrt(min(1.3,load))+lift-air;
  let aa=.049+min(.15,1.1*max(length(dx),length(dy)));
  let foam=smoothstep(-aa,aa,signal)*smoothstep(.02,.32,load);
  let relief=.94+.36*swirl.y+.46*eddy.x+.36*grain+.62*(rims.r-holes.r);
  let light=vec3f(.85,.94,1.)*(.62+.54*sun)*relief;
  let cloud=smoothstep(.008,.76,load*(1.+.88*swirl.x));
  let bubbles=mix(rgb,vec3f(.082,.17,.19)*(.52+.55*sun),.46*cloud);
  return mix(bubbles,light,foam*saturate(.89+.22*grain));
}`)

/** Resolve the solver's advected air on the displaced mesh, including
 * the old track after a turn, a throttle cut or a moving-window shift. */
export function vesselWake(material:MeshBasicNodeMaterial,pool:InteractionField,scale:number,amount:Node<'float'>,radius?:number){
  const boat=uniform(new Vector4(0,0,0,1)),drive=uniform(0),time=uniform(0)
  const noise=texture(frothTexture()),cells=texture(foamStructure())
  const surface=material.positionNode as Node<'vec3'>
  const wave=ridge(surface,boat,drive,scale) as Node<'vec3'>
  material.positionNode=surface.add(vec3(0,wave.x,0))
  const {field,size,origin,focus}=pool
  const foam=storage(field,'vec4').toReadOnly()
  // The jets entrain surrounding water as they age. Spread their
  // bubble layer radially about the actual stern arc on the turn.
  let point=surface.xz
  if(radius){
    const center=boat.xy.add(vec2(boat.w,boat.z.negate()).mul(radius))
    const radial=point.sub(center)
    const spread=wave.z.smoothstep(6,18).mul(.37)
    const delta=radial.length().sub(Math.hypot(radius,6.5))
    point=point.sub(radial.mul(delta.mul(spread).div(radial.length().max(1))))
  }
  const grid=point.sub(origin).add(32).mul((size-1)/64).clamp(0,size-1.0001)
  const cell=floor(grid),f=fract(grid)
  const i=uint(cell.y.mul(size).add(cell.x))
  const row=(j:number)=>mix(foam.element(i.add(uint(j))).w,foam.element(i.add(uint(j+1))).w,f.x)
  const range=(focus?point.sub(focus):point).abs()
  const fade=range.x.max(range.y).smoothstep(focus?21:27,focus?27:32).oneMinus()
  const mass=mix(row(0),row(size),f.y).mul(fade)
  material.colorNode=wash({rgb:material.colorNode!,p:positionWorld,wave:varying(wave),mass:varying(mass),
    amount,t:time,scale,noise,smp:noise,cells,linear:cells}) as Node<'vec3'>
  return {
    update(t:number,pose:{x:number,z:number,heading:number},speed:number){
      time.value=t
      drive.value=Math.min(1,Math.max(0,speed/(2.55*scale)))**2
      boat.value.set(pose.x,pose.z,Math.sin(pose.heading),Math.cos(pose.heading))
    },
    dispose(){noise.value.dispose();cells.value.dispose()},
  }
}
