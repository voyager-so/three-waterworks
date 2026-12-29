import {DoubleSide,InstancedBufferGeometry,Mesh,MeshBasicNodeMaterial,PlaneGeometry,type Node,type Texture} from 'three/webgpu'
import {cameraPosition,float,instanceIndex,positionGeometry,positionWorld,texture,uv,varying,vec2,wgslFn} from 'three/tsl'
import type {createWaveBands} from './bands.js'

// Cut the water into parallel strips normal to the wind. A falling
// derivative of elevation brackets a summit. Interpolate the zero,
// fading the two overlapping searches across each four metre stride.
const curl=wgslFn(`fn galeLip(x:f32,u:f32,i:u32,eye:vec3f,wind:vec3f,hs:f32,
    shape:texture_2d<f32>,slope:texture_2d<f32>,chop:texture_2d<f32>,smp:sampler)->vec4f{
  let axis=wind.xy;
  let side=vec2f(axis.y,-axis.x);
  let across=floor(dot(side,eye.xz)*6.)/6.+x;
  let along=4.*(floor(dot(axis,eye.xz)*.25)+f32(i)-8.);
  let q=across*side+along*axis;
  let origin=.5/f32(textureDimensions(shape).x);
  let st=q/512.+origin;
  let back=textureSampleLevel(slope,smp,st-3.*axis/512.,0.);
  let front=textureSampleLevel(slope,smp,st+3.*axis/512.,0.);
  let l=dot(back.xy,axis);
  let r=dot(front.xy,axis);
  let at=clamp(-(l+r)/max(.16,r-l),-1.,1.);
  let summit=q+axis*3.*at;
  let swell=textureSampleLevel(shape,smp,summit/512.+origin,0.);
  let size=f32(textureDimensions(chop).x);
  let small=textureSampleLevel(chop,smp,summit/64.+.5/size,1.);
  let base=vec3f(summit.x,0.,summit.y)+swell.xyz+small.xyz;
  let range=1.-smoothstep(15.,26.,length(base-eye));
  let height=smoothstep(-.05,.24,base.y/max(.5,hs));
  let pinch=smoothstep(.16,.41,1.-swell.w);
  let curl=smoothstep(.064,.41,r-l)*height*pinch*range;
  let fade=1.-smoothstep(.26,.91,abs(at));
  // The shorter wind sea sets the phase and local launch angle.
  // A fixed lateral wavelength produces a row of identical arches.
  let edge=clamp(dot(small.xz,axis)*2.4+small.y,-1.,1.);
  // Outward and then down under gravity. At the foot the jet
  // narrows and turns back into the face, leaving an open hollow.
  let drive=curl*clamp(1.08+.2*small.y+.1*edge,.65,1.39);
  let s=u*1.07;
  let lift=s*(3.43+.24*edge-4.905*s);
  let run=-.41+2.24*sin(u*1.94)+.14*edge*u;
  let pos=base+drive*vec3f(run*axis.x,lift-.16+.056*edge,run*axis.y);
  return vec4f(pos,fade*curl);
}`)

const glaze=wgslFn(`fn lipFilm(p:vec3f,eye:vec3f,sun:vec3f,key:vec3f,q:vec2f,strip:vec2f,t:f32,strength:f32,
    amount:f32,map:texture_2d<f32>,smp:sampler)->vec4f{
  // Invert the local strip parametrisation. Adjacent searches can
  // converge on different summits. Do not bridge them with a glass
  // triangle when the surface is stretched past the sampling interval.
  let dx=dpdx(strip);
  let dy=dpdy(strip);
  let det=abs(dx.x*dy.y-dx.y*dy.x);
  let span=length(dpdx(p)*dy.y-dpdy(p)*dx.y);
  let strain=span/max(1.e-12,64.*det);
  let resolution=1.-smoothstep(1.53,3.1,strain);
  let area=cross(dpdx(p),dpdy(p));
  let normal=area*inverseSqrt(max(1.e-14,dot(area,area)));
  let view=normalize(eye-p);
  let back=pow(saturate(dot(-view,sun)),3.);
  // Parameterise the jet by metres along the arc. Using the unit
  // interval here stretches individual bubbles into vertical bands.
  let a=vec2f(q.x,3.9*q.y-2.98*t);
  let folds=textureSample(map,smp,a*vec2f(.16,.18)).rg-.5;
  let film=textureSample(map,smp,a*vec2f(.46,.41)+.12*folds);
  let fine=textureSample(map,smp,a*vec2f(1.26,1.13)+.14*film.rg);
  let body=.63*folds.x+.52*film.r+.39*fine.g+.12*fine.a;
  let holes=smoothstep(.24,.48,body-.54*q.y*q.y);
  let air=saturate(amount*smoothstep(.33,.64,body+.68*q.y-.17));
  let glint=pow(1.-abs(dot(view,normal)),3.);
  let through=vec3f(.014,.153,.119)*(.72+.61*glint+back*(1.28+1.71*film.g));
  let shade=.35+.46*abs(dot(normal,sun))+.32*film.g;
  let shadow=1.-.54*smoothstep(.38,.77,q.y)*(1.-smoothstep(.72,.94,q.y));
  let white=(vec3f(.42,.55,.61)+key*shade)*(.51+.73*fine.r+.34*fine.a);
  let alpha=smoothstep(.04,.71,strength)*smoothstep(.0,.11,q.y)*(1.-smoothstep(.37,.74,q.y));
  return vec4f(mix(through,white,air)*shadow,alpha*holes*resolution*(.5+.19*air));
}`)

export function createLip(waves:ReturnType<typeof createWaveBands>,wind:Node<'vec3'>,t:Node<'float'>,
    sun:Node<'vec3'>,key:Node<'vec3'>,amount:Node<'float'>,map:Texture){
  const geometry=new InstancedBufferGeometry()
  const plane=new PlaneGeometry(64,1,384,16)
  geometry.setIndex(plane.index)
  for(const name of ['position','uv'])geometry.setAttribute(name,plane.getAttribute(name))
  geometry.instanceCount=17
  const [long,short]=waves.bands
  const shape=texture(long.shape),foam=texture(map)
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide})
  material.forceSinglePass=true
  const at=curl({x:positionGeometry.x,u:uv().y,i:instanceIndex,eye:cameraPosition,wind,hs:float(waves.significantHeight),
    shape,slope:texture(long.slope),chop:texture(short.shape),smp:shape}) as Node<'vec4'>
  material.positionNode=at.xyz
  const color=glaze({p:positionWorld,eye:cameraPosition,sun,key,q:vec2(positionWorld.xz.dot(vec2(wind.y,wind.x.negate())),uv().y),t,strength:varying(at.w),
    strip:uv(),amount,map:foam,smp:foam}) as Node<'vec4'>
  material.colorNode=color.xyz
  material.opacityNode=color.w
  const mesh=new Mesh(geometry,material)
  mesh.frustumCulled=false
  mesh.name='Overturning gale crests'
  return {mesh,dispose(){mesh.removeFromParent();geometry.dispose();material.dispose()}}
}
