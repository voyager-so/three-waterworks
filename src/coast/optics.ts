import {DataTexture,HalfFloatType,LinearFilter,RedFormat,DataUtils,type Node} from 'three/webgpu'
import {cameraProjectionMatrix,cameraViewMatrix,float,positionWorld,screenUV,texture,viewportTexture,wgsl,wgslFn} from 'three/tsl'
import type {CoastField} from './field.js'

const project=wgsl(`
fn bayUV(p:vec3f,view:mat4x4f,proj:mat4x4f)->vec2f{
  let clip=proj*view*vec4f(p,1.);
  return .5+vec2f(.5,-.5)*clip.xy/max(.001,clip.w);
}
fn bayEdge(st:vec2f)->f32{
  return smoothstep(0.,.04,min(min(st.x,st.y),min(1.-st.x,1.-st.y)));
}`)

// Four bilinear taps evaluate a cubic B-spline of the bed. Subtract
// it from the continuous wet stage before taking the coverage ramp.
const signedDepth=wgslFn(`fn coastDepth(p:vec3f,h:f32,bed:texture_2d<f32>,linear:sampler,scale:f32)->f32{
  if(h<=0.||h>.22||max(abs(p.x),abs(p.z))*scale>.48){return h;}
  let size=vec2f(textureDimensions(bed));
  let grid=(.5+p.xz*scale)*size-.5;
  let f=fract(grid);
  let g=1.-f;
  let a=g*g*g/6.;
  let b=(4.-6.*f*f+3.*f*f*f)/6.;
  let d=f*f*f/6.;
  let w=a+b;
  let lo=(floor(grid)+.5-a/w)/size;
  let hi=(floor(grid)+1.5+d/(1.-w))/size;
  let north=mix(textureSampleLevel(bed,linear,hi,0.).r,textureSampleLevel(bed,linear,vec2f(lo.x,hi.y),0.).r,w.x);
  let south=mix(textureSampleLevel(bed,linear,vec2f(hi.x,lo.y),0.).r,textureSampleLevel(bed,linear,lo,0.).r,w.x);
  let depth=p.y-mix(north,south,w.y);
  return mix(h,depth,smoothstep(0.,.009,h)*(1.-smoothstep(.043,.22,h)));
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
  // Limit travel by the distance left in the direction of the bend.
  // Fading by the projected destination can fold a strip back on itself.
  let room=select(st,1.-st,delta>vec2f(0.));
  let edge=abs(delta)/max(room,vec2f(.0001));
  let scaleUV=inverseSqrt(1.+16.*dot(edge,edge));
  let ok=smoothstep(.001,.015,h)*(1.-smoothstep(.9,2.,travel));
  let uv=st+delta*(scaleUV*ok/(1.+3.8*length(delta)));
  // A bar between the eye and the submerged hit can fill the
  // transmitted pixel with sunlit dry sand. Test the near part of the
  // sightline against the same bed used for the reflection trace.
  var blocked=0.;
  if(ray.y>-.67 && travel>.012 && travel<2. && ok>0.){
    let hit=p+bent*travel;
    let sight=-normalize((view*vec4f(hit,1.)).xyz*mat3x3f(view[0].xyz,view[1].xyz,view[2].xyz));
    var dist=.14;
    for(var j=0;j<6;j++){
      let at=hit+sight*dist;
      let terrain=textureSampleLevel(bed,linear,.5+at.xz*scale,0.).r;
      let dry=smoothstep(-.024,.027,terrain-p.y);
      blocked=max(blocked,dry*smoothstep(-.034,.015,terrain-at.y));
      dist*=1.73;
    }
  }
  let rgb=mix(textureSampleLevel(color,smp,uv,0.).rgb,textureSampleLevel(color,smp,st,0.).rgb,blocked);
  return vec4f(rgb,select(travel,12.,bent.y>-.15));
}`,[project])

// March against the original bed so water cannot reflect itself. The
// opaque viewport supplies the hit colour, with sky at offscreen misses.
const mirror=wgslFn(`fn bayMirror(p:vec3f,r:vec3f,h:f32,sky:vec3f,view:mat4x4f,proj:mat4x4f,
  color:texture_2d<f32>,smp:sampler,bed:texture_2d<f32>,linear:sampler,scale:f32)->vec3f{
  if(r.y<-.06||r.y>.84||h>2.6||max(abs(p.x),abs(p.z))*scale>.48){return sky;}
  // Give near misses a partial reflection. A binary first-hit test
  // produces jagged islands as grazing rays skim the bank.
  var dist=.047;
  var confidence=0.;
  var hit=0.;
  for(var j=0;j<11;j++){
    let at=p+r*dist;
    let gap=at.y-textureSampleLevel(bed,linear,.5+at.xz*scale,0.).r;
    let width=.014+.024*dist;
    let weight=1.-smoothstep(-width,width,gap);
    if(weight>confidence){
      hit=mix(hit,dist,1.-confidence/max(.001,weight));
      confidence=weight;
    }
    if(confidence>.995){break;}
    dist=dist*1.61+.022;
  }
  let uv=bayUV(p+r*hit,view,proj);
  let weight=.83*(1.-smoothstep(.68,.84,r.y))*confidence*bayEdge(uv)*(1.-smoothstep(1.8,2.6,h))*smoothstep(-.06,.08,r.y);
  return mix(sky,textureSampleLevel(color,smp,uv,0.).rgb,weight);
}`,[project])

export function shoreOptics(n:Node<'vec3'>,ray:Node<'vec3'>,sky:Node<'vec3'>,h:Node<'float'>,{size,dx,state}:CoastField){
  const color=viewportTexture()
  color.value.magFilter=LinearFilter
  const data=Uint16Array.from({length:size*size},(_,i)=>DataUtils.toHalfFloat(Math.min(65504,state.array[4*i+3])))
  const map=new DataTexture(data,size,size,RedFormat,HalfFloatType)
  map.minFilter=map.magFilter=LinearFilter
  map.needsUpdate=true
  const bed=texture(map)
  const depth=signedDepth(positionWorld,h,bed,bed,float(1/(dx*size))) as Node<'float'>
  const args={p:positionWorld,h:depth,view:cameraViewMatrix,proj:cameraProjectionMatrix,color,smp:color,bed,linear:bed,scale:1/(dx*size)}
  return {
    depth,bed:bottom({...args,n,st:screenUV}) as Node<'vec4'>,
    reflection:mirror({...args,r:ray,sky}) as Node<'vec3'>,
    dispose(){color.dispose();map.dispose()},
  }
}
