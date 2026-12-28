import {DataTexture,HalfFloatType,LinearFilter,RedFormat,DataUtils,type Node} from 'three/webgpu'
import {cameraProjectionMatrix,cameraViewMatrix,positionWorld,screenUV,texture,viewportTexture,wgsl,wgslFn} from 'three/tsl'
import type {CoastField} from './field.js'

const project=wgsl(`
fn bayUV(p:vec3f,view:mat4x4f,proj:mat4x4f)->vec2f{
  let clip=proj*view*vec4f(p,1.);
  return .5+vec2f(.5,-.5)*clip.xy/max(.001,clip.w);
}
fn bayEdge(st:vec2f)->f32{
  return smoothstep(0.,.04,min(min(st.x,st.y),min(1.-st.x,1.-st.y)));
}`)

// The solver supplies vertical thickness. Trace through a locally sloping
// bottom, keeping the bend short at depth discontinuities.
const bottom=wgslFn(`fn bayBottom(p:vec3f,n:vec3f,st:vec2f,h:f32,view:mat4x4f,proj:mat4x4f,
  color:texture_2d<f32>,smp:sampler,bed:texture_2d<f32>,linear:sampler,scale:f32)->vec4f{
  let ray=normalize((view*vec4f(p,1.)).xyz*mat3x3f(view[0].xyz,view[1].xyz,view[2].xyz));
  let bent=refract(ray,n,1./1.333);
  var travel=max(.0,h)/max(.23,-bent.y);
  let floor=textureSampleLevel(bed,linear,.5+(p.xz+bent.xz*travel)*scale,0.).r;
  travel=clamp((p.y-floor)/max(.23,-bent.y),.25*travel,1.5*travel);
  let delta=bayUV(p+bent*travel,view,proj)-st;
  let uv=st+delta/(1.+6.*length(delta));
  let ok=bayEdge(uv)*smoothstep(.004,.08,h)*(1.-smoothstep(.9,2.,travel));
  let rgb=mix(textureSampleLevel(color,smp,st,0.).rgb,textureSampleLevel(color,smp,uv,0.).rgb,ok);
  return vec4f(rgb,select(travel,12.,bent.y>-.15));
}`,[project])

// March against the original bed so water cannot reflect itself. The
// opaque viewport supplies the hit colour, with sky at offscreen misses.
const mirror=wgslFn(`fn bayMirror(p:vec3f,r:vec3f,h:f32,sky:vec3f,view:mat4x4f,proj:mat4x4f,
  color:texture_2d<f32>,smp:sampler,bed:texture_2d<f32>,linear:sampler,scale:f32)->vec3f{
  if(r.y<.01||h>2.6||max(abs(p.x),abs(p.z))*scale>.48){return sky;}
  var dist=.047;
  for(var j=0;j<10;j++){
    let at=p+r*dist;
    let gap=at.y-textureSampleLevel(bed,linear,.5+at.xz*scale,0.).r;
    if(gap<0.){
      var lo=max(0.,(dist-.018)/1.64);
      var hi=dist;
      for(var k=0;k<3;k++){
        let mid=.5*(lo+hi);
        let q=p+r*mid;
        if(q.y>textureSampleLevel(bed,linear,.5+q.xz*scale,0.).r){lo=mid;}else{hi=mid;}
      }
      let uv=bayUV(p+r*hi,view,proj);
      let weight=.83*bayEdge(uv)*(1.-smoothstep(1.8,2.6,h));
      return mix(sky,textureSampleLevel(color,smp,uv,0.).rgb,weight);
    }
    dist=dist*1.64+.018;
  }
  return sky;
}`,[project])

export function shoreOptics(n:Node<'vec3'>,ray:Node<'vec3'>,sky:Node<'vec3'>,h:Node<'float'>,{size,dx,state}:CoastField){
  const color=viewportTexture()
  const data=Uint16Array.from({length:size*size},(_,i)=>DataUtils.toHalfFloat(Math.min(65504,state.array[4*i+3])))
  const map=new DataTexture(data,size,size,RedFormat,HalfFloatType)
  map.minFilter=map.magFilter=LinearFilter
  map.needsUpdate=true
  const bed=texture(map)
  const args={p:positionWorld,h,view:cameraViewMatrix,proj:cameraProjectionMatrix,color,smp:color,bed,linear:bed,scale:1/(dx*size)}
  return {
    bed:bottom({...args,n,st:screenUV}) as Node<'vec4'>,
    reflection:mirror({...args,r:ray,sky}) as Node<'vec3'>,
    dispose(){color.dispose();map.dispose()},
  }
}
