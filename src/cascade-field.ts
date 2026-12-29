import { wgsl } from 'three/tsl'

export const field=wgsl(`
fn dropHash(p:vec2f)->f32{
  var a=fract(p.xyx*vec3f(.1031,.11369,.13787));
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
fn dropNoise(p:vec2f)->f32{
  let a=floor(p);
  let s=fract(p);
  let v=s*s*(3.-2.*s);
  return mix(mix(dropHash(a),dropHash(a+vec2f(1.,0.)),v.x),
    mix(dropHash(a+vec2f(0.,1.)),dropHash(a+vec2f(1.,1.)),v.x),v.y);
}
// Shared whitewater follows the same parcels across the lip. Birth is the
// instant of crossing, in the future upstream and in the past downstream.
fn lipColor(x:f32,born:f32,air:f32,amount:f32,key:vec3f)->vec3f{
  let q=vec2f(x,born*3.6);
  let warp=dropNoise(q*vec2f(3.,4.));
  let ripple=dropNoise(q*vec2f(12.,11.)+warp);
  let specks=dropNoise(q*vec2f(39.,34.)+ripple);
  let foam=smoothstep(.57,.77,.36*warp+.39*ripple+.25*specks+.26*(air-.42));
  let glass=mix(vec3f(.011,.112,.105),vec3f(.05,.37,.305),warp*ripple);
  return mix(glass,vec3f(.94,1.22,1.33)*key,saturate(foam*amount))*(.58+.77*specks);
}
`)
