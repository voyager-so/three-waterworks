import {wgsl} from 'three/tsl'

// Triplanar sampling keeps the pores round on the steep sides of a rib.
// The bedding itself is a continuous field through the rock, so a fracture
// crossing the shoulder of a boulder doesn't change direction at the top.
export const outcrop=wgsl(`
fn mineral(p:vec3f,n:vec3f,map:texture_2d<f32>,smp:sampler)->vec4f{
  let w=n*n*n*n;
  return (textureSample(map,smp,p.zy)*w.x+textureSample(map,smp,p.xz)*w.y+
          textureSample(map,smp,p.xy)*w.z)/max(.001,w.x+w.y+w.z);
}
fn strata(p:vec3f,a:vec4f,b:vec4f,c:vec4f,exposure:f32,warp:vec2f)->vec3f{
  let fold=p.y+.31*p.x-.14*p.z+.21*a.r+.043*b.g+.014*c.r+warp.y;
  let fault=.93*p.x+.28*p.y+.51*p.z+.4*a.g+.054*b.r+.012*c.g+warp.x;
  let scale=length(fwidth(p));
  let cut=abs(fract(fault)-.5);
  let joint=(1.-smoothstep(.004,.024+scale*.38,cut))*smoothstep(.23,.62,b.g);
  let bed=3.1*fold+.32*sin(7.*fold)+.23*smoothstep(.48,.52,fract(fault));
  let seam=fract(bed);
  let split=1.-smoothstep(.02,.14,abs(seam-.5));
  let lip=smoothstep(.49,.66,seam)*(1.-smoothstep(.66,.92,seam));
  let near=1.-smoothstep(.026,.14,scale);
  let relief=(1.-.77*joint)*(1.+(.48*lip-.65*split+.13*sin(41.*fold))*near);
  let warm=smoothstep(.21,.79,.61*a.g+.27*b.r+.12*c.g+.13*exposure*sin(8.*fold));
  let flecks=smoothstep(.64,.86,.47*b.g+.53*c.r);
  let grain=max(.31,.95+.56*(b.r-.5)+.81*(c.g-.5)-.23*c.b+.16*c.a+.47*flecks);
  return mix(vec3f(.68,.78,.91),vec3f(1.47,1.13,.82),warm)*grain*mix(1.,relief,near*exposure);
}
fn bedding(p:vec3f,a:vec4f,b:vec4f,c:vec4f)->vec3f{
  return strata(p,a,b,c,1.,vec2f(0.));
}
// Weathered tops retain the grain but lose the ribs. Vary the spacing
// over several metres and let the less resistant seams die out in patches.
fn coastalBeds(p:vec3f,n:vec3f,a:vec4f,b:vec4f,c:vec4f)->vec3f{
  let drift=sin(dot(p,vec3f(.71,.24,-.55))+.8*a.g);
  let bend=sin(dot(p,vec3f(.28,.61,.89))+.69*a.r);
  let warp=vec2f(.63*drift+.29*bend,.21*bend-.09*drift);
  let face=1.-smoothstep(.43,.87,abs(n.y));
  let intact=smoothstep(.18,.62,.56*a.r+.44*b.g);
  return strata(p,a,b,c,face*(.56+.44*intact),warp);
}`)
