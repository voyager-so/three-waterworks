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
  return vec3f(.105*peak-.043*trough+.14*runup,max(peak,runup),aft);
}`)

const wash=wgslFn(`fn propWash(rgb:vec3f,p:vec3f,wave:vec3f,mass:f32,amount:f32,t:f32,scale:f32,
    noise:texture_2d<f32>,smp:sampler,cells:texture_2d<f32>,linear:sampler)->vec3f{
  // The solver carries the long trail. Let the smaller eddies shear in
  // opposite directions, at fixed world scales independent of the beam.
  let q=p.xz-vec2f(.083,.049)*t;
  let dx=dpdx(q);
  let dy=dpdy(q);
  let pixel=max(length(dx),length(dy));
  let trail=smoothstep(4.,7.,wave.z);
  let spent=smoothstep(8.,18.,wave.z);
  let load=amount*(mass*mix(.87,1.52,trail)*(1.-.39*spent)+(.89+.28*(scale-1.))*wave.y);
  if(load<.006){return rgb;}
  let swirl=textureSampleGrad(noise,smp,q*.082,dx*.082,dy*.082).rg-.5;
  let eddy=textureSampleGrad(noise,smp,q*.27+.034*swirl+t*.009,dx*.27,dy*.27).rg-.5;
  let warp=q+.19*swirl+.046*eddy;
  let turn=mat2x2f(.8,.6,-.6,.8);
  let uv=warp*(.264/scale);
  let du=dx*(.264/scale);
  let dv=dy*(.264/scale);
  let pores=textureSampleGrad(cells,linear,uv,du,dv);
  let rim=textureSampleGrad(cells,linear,uv+vec2f(.0027,.0019),du,dv);
  let fine=textureSampleGrad(cells,linear,turn*warp*.76,turn*dx*.76,turn*dy*.76);
  // Dense sheets surround a deeper cloud of entrained air. As they
  // drain, round windows grow together and thin their intervening walls.
  let swirlLoad=.78*swirl.x+.49*eddy.y;
  let air=dot(pores.rg,vec2f(.62,.29))+dot(fine.rg,vec2f(.23,.12));
  let grain=.52-pores.b+.64*(pores.a-.26);
  let mist=.5-fine.b+.49*(fine.a-.28);
  let wet=saturate(load*(1.+swirlLoad));
  let signal=.79*sqrt(min(1.2,load))+swirlLoad+.09*grain+.11*mist-air+.015;
  let aa=.13+min(.18,2.1*pixel);
  let foam=smoothstep(-aa,aa,signal)*smoothstep(.012,.21,load);
  let relief=clamp(.83+.36*swirl.y+.34*eddy.x+.22*grain+.18*mist
      +.51*(rim.r-pores.r)+.24*clamp(signal,-.4,.5),.35,1.43);
  let light=mix(vec3f(.92,1.07,1.14),vec3f(.55,.68,.75),scale-1.)*relief;
  let cloud=smoothstep(.005,.63,wet+.42*sqrt(wet));
  let plume=mix(vec3f(.019,.16,.178),vec3f(.114,.462,.418),wet)*(.84+.75*eddy.y+.63*swirl.x);
  let bubbles=mix(rgb,plume*(1.-.44*(scale-1.)),.67*cloud);
  return mix(bubbles,light,foam*clamp(.9+.17*mist+.14*grain,.52,.98));
}`)

/** Resolve the solver's advected air on the displaced mesh, including
 * the old track after a turn, a throttle cut or a moving-window shift. */
export function vesselWake(material:MeshBasicNodeMaterial,pool:InteractionField,scale:number,amount:Node<'float'>,radius?:number){
  const boat=uniform(new Vector4(0,0,0,1)),drive=uniform(0),time=uniform(0)
  const noise=texture(frothTexture()),cells=texture(foamStructure())
  const surface=material.positionNode as Node<'vec3'>
  // The cutter has a separate displaced shoulder. Only shade its
  // advected stern wash here, without a second bow ridge.
  const aft=surface.xz.sub(boat.xy).dot(boat.zw).div(scale).negate().add(3.12)
  const wave=radius?vec3(0,0,aft):ridge(surface,boat,drive,scale) as Node<'vec3'>
  if(!radius)material.positionNode=surface.add(vec3(0,wave.x,0))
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
  const mass=mix(row(0),row(size),f.y).mul(fade).mul(radius?aft.smoothstep(2,5):1)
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
