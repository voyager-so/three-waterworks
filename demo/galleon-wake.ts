import {type Node} from 'three/webgpu'
import {cameraPosition, positionGeometry, positionWorld, texture, uniform, varying, vec3, vec4, wgslFn} from 'three/tsl'
import {frothTexture} from '../src/spectral/froth'
import {foamStructure} from '../src/detail/foam-structure'
import type {createBluewater} from '../src'
import type {createGalleonMotion} from './galleon-motion'

// The free surface is already displaced horizontally by the three wave
// bands. Raise a diverging wave in hull space, but advect the bubble
// structure in the original spectral coordinates to ride the swells.
const shoulder=wgslFn(`fn bowRise(q:vec3f,impact:f32)->f32{
  let run=14.5-q.z;
  let beam=1.27+.73*min(11.,run)-.029*min(11.,run)*min(11.,run);
  let dx=abs(q.x)-beam;
  let behind=smoothstep(-.7,2.,run)*(1.-smoothstep(15.,33.,run));
  let wet=smoothstep(-2.1,-.1,q.y-.37*max(0.,q.z-11.));
  let bow=1.-smoothstep(5.,15.,run);
  let ridge=wet*(.39+bow*(.52+impact*.84))*exp(-dx*dx*.48);
  let trough=exp(-.34*(dx-2.61)*(dx-2.61))*.28*wet;
  // Water displaced sideways from below the rising forefoot.
  let hollow=.81*bow*(1.-wet)*exp(-.14*q.x*q.x);
  return behind*(ridge-trough-hollow);
}`)

const foam=wgslFn(`fn wash(color:vec3f,p:vec3f,q:vec3f,uv:vec2f,t:f32,strength:f32,key:vec3f,
    froth:texture_2d<f32>,cells:texture_2d<f32>,smp:sampler)->vec3f{
  let dx=dpdx(uv);
  let dy=dpdy(uv);
  let run=14.8-q.z;
  // Windrows are long parallel filaments on the spectral surface.
  // The wave lifts them. Only the downwind drift moves their UVs.
  let wind=vec2f(.48,.877);
  let across=vec2f(-wind.y,wind.x);
  let lane=vec2f(dot(uv,across),dot(uv,wind)-t*1.25);
  let bend=textureSample(froth,smp,lane*vec2f(.038,.013)).xy-.5;
  let threads=textureSample(froth,smp,(lane+bend*.67)*vec2f(.78,.077)).xy;
  let drift=textureSample(froth,smp,uv*.24+bend*.3-wind*.18*t).rg;
  let line=smoothstep(.48,.91,threads.x+.22*bend.y)*smoothstep(.37,.79,drift.x+.29*threads.y-.08);
  let crest=smoothstep(-2.6,2.2,p.y+bend.x);
  let surface=color*(.71+.32*crest)+strength*line*(.009+.068*crest)*vec3f(.55,.73,.77);
  if(run< -2. || run>212. || abs(q.x)>55. || strength<=0.){return surface;}
  let st=uv-vec2f(.29,.64)*t;
  let large=textureSampleGrad(froth,smp,st*.033,dx*.033,dy*.033).xy-.5;
  let turn=st+large*2.5;
  let eddy=textureSampleGrad(froth,smp,turn*.139,dx*.139,dy*.139).xy-.5;
  let qx=abs(mix(q.x,p.x,smoothstep(21.,34.,run)));
  let width=1.6+min(run,13.)*(.64-.019*min(run,13.));
  let wake=max(0.,run-19.);
  let offset=qx+(.63*large.x+.4*eddy.y)*(2.+wake*.094);
  let edge=width+.212*wake;
  let flank=(offset-edge)/(.7+.068*run);
  let wall=exp(-flank*flank*.45);
  let entry=smoothstep(-2.5,-.2,q.y-.57*max(0.,q.z-11.));
  let fall=(1.-entry)*exp(-.21*qx*qx)*(1.-smoothstep(4.,10.,run));
  let birth=smoothstep(-1.6,2.,run)*(mix(entry,1.,smoothstep(2.,12.,run))+.62*fall);
  let tail=smoothstep(16.,33.,run)*(1.-smoothstep(.29,1.03,offset/(6.+.095*wake)));
  let chine=1.-smoothstep(1.4,max(1.41,width+.42),offset);
  let band=wall*.89+chine*.86*(1.-smoothstep(14.,32.,run));
  // Entrained air persists down the centre, while the paired shoulders
  // diverge and lose density much faster. Break up the windward edge.
  let trail=tail*(.73+.21*threads.x+.41*bend.x)*exp(-.011*wake);
  let mass=strength*birth*(band*exp(-.032*wake)+trail)*(1.-smoothstep(152.,212.,run));
  if(mass<.008){return surface;}
  let grain=turn+.67*eddy;
  let bubbles=textureSampleGrad(cells,smp,grain*.092,dx*.092,dy*.092);
  let drops=textureSampleGrad(froth,smp,grain*.77,dx*.77,dy*.77);
  let holes=dot(bubbles,vec4f(.38,.27,.14,-.1))+.4*drops.r+.18*drops.b;
  let field=mass*(.89+.93*large.y+.87*eddy.x+.21*(threads.x-.5));
  let air=smoothstep(.04,.8,field);
  let cover=smoothstep(-.12,.19,field-holes);
  let frothLight=(vec3f(.46,.57,.63)+key*.54)*(.78+.34*drops.g+.25*eddy.y+.16*bubbles.a);
  let plume=mix(surface,vec3f(.068,.234,.23),air*.59);
  return mix(plume,frothLight*(.49+.48*crest+.16*threads.y),cover);
}`)

export function shipWake(sea:ReturnType<typeof createBluewater>,motion:ReturnType<typeof createGalleonMotion>,density:number){
  const {material}=sea.mesh
  const map=frothTexture(),cells=foamStructure(),source=texture(map)
  const time=uniform(0),impact=uniform(0),amount=uniform(1),inverse=uniform(motion.inverse)
  const local=(p:Node<'vec3'>)=>inverse.mul(vec4(p,1)).xyz
  const base=material.positionNode as Node<'vec3'>
  const height=shoulder(local(base),impact) as Node<'float'>
  material.positionNode=base.add(vec3(0,height.mul(amount.min(1)),0))
  const uv=varying(positionGeometry.xz.add(cameraPosition.xz.mul(density).floor().div(density)))
  material.colorNode=foam(material.colorNode!,positionWorld,local(positionWorld),uv,time,amount,sea.sky.sunColor,
    source,texture(cells),source) as Node<'vec3'>
  return {
    update(slam:number,strength:number){
      time.value=motion.time
      impact.value=slam
      amount.value=strength
    },
    dispose(){map.dispose();cells.dispose()},
  }
}
