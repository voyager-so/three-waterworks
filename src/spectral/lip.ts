import {InstancedBufferGeometry,Mesh,MeshBasicNodeMaterial,PlaneGeometry,type Camera,type Node,type Texture} from 'three/webgpu'
import {cameraNear,cameraPosition,float,Fn,If,instanceIndex,Loop,positionGeometry,positionView,positionWorld,
  texture,uniform,uv,varying,varyingProperty,vec2,vec3,vec4,wgslFn} from 'three/tsl'
import type {createWaveBands} from './bands.js'

// Cut the water into parallel strips normal to the wind. A falling
// derivative of elevation brackets a summit. Interpolate the zero,
// fading the two overlapping searches across each four metre stride.
const find=wgslFn(`fn galeSummit(x:f32,i:u32,eye:vec3f,wind:vec3f,
    slope:texture_2d<f32>,smp:sampler)->vec4f{
  let axis=wind.xy;
  let side=vec2f(axis.y,-axis.x);
  let across=floor(dot(side,eye.xz)*6.)/6.+x;
  let along=4.*(floor(dot(axis,eye.xz)*.25)+f32(i)-8.);
  let q=across*side+along*axis;
  let origin=.5/f32(textureDimensions(slope).x);
  let st=q/512.+origin;
  let back=textureSampleLevel(slope,smp,st-3.*axis/512.,0.);
  let front=textureSampleLevel(slope,smp,st+3.*axis/512.,0.);
  let l=dot(back.xy,axis);
  let r=dot(front.xy,axis);
  let at=clamp(-(l+r)/max(.16,r-l),-1.,1.);
  let summit=q+axis*3.*at;
  // Only a bracket with rising water behind and falling water ahead
  // can launch a lip. Fade between the overlapping search windows.
  let bracket=smoothstep(0.,.11,-l)*smoothstep(0.,.11,r);
  let reach=1.-smoothstep(.27,.68,abs(at));
  let pinch=smoothstep(.16,.41,1.-textureSampleLevel(slope,smp,summit/512.+origin,0.).z);
  return vec4f(summit,bracket*reach*pinch,smoothstep(.064,.41,r-l));
}`)

const curl=wgslFn(`fn galeLip(v:f32,eye:vec3f,axis:vec2f,hs:f32,base:vec3f,small:vec3f,summit:vec2f)->vec4f{
  let distance=length(base-eye);
  let range=smoothstep(1.4,4.6,distance)*(1.-smoothstep(15.,26.,distance));
  let height=smoothstep(-.05,.24,base.y/max(.5,hs));
  let strength=summit.x*summit.y*height;
  let edge=clamp(dot(small.xz,axis)*2.4+small.y,-1.,1.);
  let drive=strength*clamp(.89+.16*small.y+.12*edge,.55,1.15);
  // A closed section goes out along the underside of the jet and
  // returns over its upper skin. Both roots start inside the wave.
  let turn=6.2831853*v;
  let u=.5-.5*cos(turn);
  let launch=1.94+.25*edge;
  let run=(1.53+.21*edge)*u-.37*u*u;
  let lift=u*(launch-2.24*u)-.10;
  let tangent=vec2f(1.53+.21*edge-.74*u,launch-4.48*u);
  let normal=normalize(vec2f(-tangent.y,tangent.x));
  let skin=-sin(turn)*(.24-.09*u);
  let section=vec2f(run,lift)+skin*normal;
  let p=base+drive*vec3f(section.x*axis.x,section.y,section.x*axis.y);
  return vec4f(p,strength*range);
}`)

const glaze=wgslFn(`fn lipFilm(p:vec3f,eye:vec3f,sun:vec3f,key:vec3f,x:f32,strip:vec2f,t:f32,strength:f32,
    clearance:f32,amount:f32,map:texture_2d<f32>,smp:sampler)->vec4f{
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
  let u=.5-.5*cos(6.2831853*strip.y);
  let q=vec2f(x,u);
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
  // Test the final surface in view space, including the fold and its
  // thickness. No visible fragments can meet the near clipping plane.
  let near=smoothstep(.35,2.6,clearance);
  let alpha=smoothstep(.035,.56,strength)*smoothstep(.0,.14,u)*near;
  return vec4f(mix(through,white,air)*shadow,alpha*holes*resolution*(.57+.24*air));
}`)

export function createLip(waves:ReturnType<typeof createWaveBands>,wind:Node<'vec3'>,t:Node<'float'>,
    sun:Node<'vec3'>,key:Node<'vec3'>,amount:Node<'float'>,map:Texture,
    surfaceAt:(q:Node<'vec2'>)=>{base:Node<'vec3'>,chop:Node<'vec3'>},
    mask?:(position:Node<'vec3'>)=>Node<'bool'>){
  const geometry=new InstancedBufferGeometry()
  const plane=new PlaneGeometry(64,1,256,24)
  geometry.setIndex(plane.index)
  for(const name of ['position','uv'])geometry.setAttribute(name,plane.getAttribute(name))
  geometry.instanceCount=17
  const slope=texture(waves.bands[0].slope),foam=texture(map)
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const summit=(find({x:positionGeometry.x,i:instanceIndex,eye:cameraPosition,wind,slope,smp:slope}) as Node<'vec4'>).toVar()
  const {base,chop}=surfaceAt(summit.xy)
  const at=curl({v:uv().y,eye:cameraPosition,axis:wind.xy,hs:float(waves.significantHeight),
    base,small:chop,summit:summit.zw}) as Node<'vec4'>
  material.positionNode=at.xyz
  const color=glaze({p:positionWorld,eye:cameraPosition,sun,key,x:positionWorld.xz.dot(vec2(wind.y,wind.x.negate())),t,
    strength:varying(at.w),clearance:positionView.z.negate().sub(cameraNear),strip:uv(),amount,map:foam,smp:foam}) as Node<'vec4'>
  material.colorNode=color.xyz
  material.opacityNode=color.w
  if(mask)material.maskNode=mask(positionWorld)
  const mesh=new Mesh(geometry,material)
  mesh.frustumCulled=false
  mesh.name='Overturning gale crests'
  return {mesh,dispose(){mesh.removeFromParent();geometry.dispose();material.dispose()}}
}

export function createWetLens(surfaceAt:(q:Node<'vec2'>)=>Node<'vec3'>,map:Texture,
    mask?:(position:Node<'vec3'>)=>Node<'bool'>){
  const geometry=new PlaneGeometry(2,2)
  const material=new MeshBasicNodeMaterial({transparent:true,depthTest:false,depthWrite:false})
  let eye:Camera|undefined
  const primary=uniform(0).onRenderUpdate(({camera})=>Number(camera===eye))
  const wet=varyingProperty('float')
  const water=varyingProperty('vec3')
  material.vertexNode=Fn(()=>{
    const depth=float(0).toVar()
    water.assign(cameraPosition)
    If(primary.greaterThan(0),()=>{
      // Invert the same horizontal displacement that draws the crest.
      // An unconverged search in a fold cannot confirm lens contact.
      const q=cameraPosition.xz.toVar()
      Loop(7,()=>{q.addAssign(cameraPosition.xz.sub(surfaceAt(q).xz).mul(.82))})
      const surface=surfaceAt(q).toVar()
      const clearance=surface.y.sub(cameraPosition.y)
      const confidence=surface.xz.sub(cameraPosition.xz).length().smoothstep(.1,.43).oneMinus()
      depth.assign(clearance.smoothstep(.02,.37).mul(confidence))
      water.assign(surface)
    })
    wet.assign(depth)
    return vec4(positionGeometry.xy.mul(depth.greaterThan(0).select(1,0)),0,1)
  })()
  const film=texture(map,uv().mul(vec2(.58,.87))).rg
  material.colorNode=vec3(.026,.14,.148).mul(film.y.mul(.4).add(.8))
  material.opacityNode=wet.mul(film.x.mul(.19).add(.48))
  if(mask)material.maskNode=mask(water)
  const mesh=new Mesh(geometry,material)
  mesh.name='Wet spectral lens'
  mesh.visible=false
  mesh.frustumCulled=false
  mesh.renderOrder=1001
  return {mesh,prepare(camera:Camera){eye=camera;mesh.visible=true},
    dispose(){mesh.removeFromParent();geometry.dispose();material.dispose()}}
}
