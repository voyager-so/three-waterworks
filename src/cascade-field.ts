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
// Vary discharge across the ledge. Keep channels stable while pulsing the
// water in each channel according to its time of departure from the lip.
fn discharge(x:f32,birth:f32)->f32{
  let grooves=dropNoise(vec2f(x*6.,.31));
  let surge=dropNoise(vec2f(x*2.8,birth*.92));
  let thread=dropNoise(vec2f(x*19.,.18*birth));
  return .52*grooves+.34*surge+.14*thread;
}

fn lipHeight(x:f32,born:f32,flow:f32,layer:f32)->f32{
  let ridge=dropNoise(vec2f(x*12.,born*5.));
  return (.04+(discharge(x,born)-.5)*.25+(ridge-.5)*.1+layer*.16*flow)*flow;
}

// Shared whitewater follows the same parcels across the lip. Birth is the
// instant of crossing, in the future upstream and in the past downstream.
fn lipColor(x:f32,born:f32,flow:f32,amount:f32,key:vec3f)->vec3f{
  let q=vec2f(x,born);
  let warp=dropNoise(q*vec2f(3.,4.));
  let ripple=dropNoise(q*vec2f(12.,11.)+warp);
  let specks=dropNoise(q*vec2f(39.,24.)+ripple);
  let foam=smoothstep(.57,.77,.36*warp+.39*ripple+.25*specks+.06*(flow-1.));
  return mix(vec3f(.027,.159,.139),vec3f(.94,1.22,1.33)*key,saturate(foam*amount))*(.58+.77*specks);
}
`)
