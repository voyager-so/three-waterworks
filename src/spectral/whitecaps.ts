import { Vector3 } from 'three/webgpu'
import { wgsl } from 'three/tsl'

/** Direction in the spectral XZ basis and downwind drift in m/s.
 * Orbital motion already comes from the mesh, so this is only wind slip. */
export function whitecapWind(direction:number,speed:number){
  return new Vector3(Math.cos(direction),Math.sin(direction),Math.min(.85,.025*speed))
}

export const lace=wgsl(`
fn saltHash(p:vec2f)->f32{
  var q=fract(p.xyx*vec3f(.1173,.1317,.1237));
  q+=dot(q,q.yzx+23.31);
  return fract((q.x+q.y)*q.z);
}
fn saltNoise(p:vec2f)->f32{
  let i=floor(p);
  let f=fract(p);
  let s=f*f*(3.-2.*f);
  return mix(mix(saltHash(i),saltHash(i+vec2f(1.,0.)),s.x),
             mix(saltHash(i+vec2f(0.,1.)),saltHash(i+1.),s.x),s.y);
}

// Surface coverage, tone, submerged air and relief.
fn whitecapCover(uv:vec2f,wind:vec3f,t:f32,pressure:f32,history:f32,crest:f32,amount:f32,
    froth:texture_2d<f32>,smp:sampler,sun:vec2f)->vec4f{
  // Work in the mesh's material frame. Warp several unrelated scales
  // together there so even small pores follow the same downwind slip.
  let crossWind=vec2f(-wind.y,wind.x);
  let flow=vec2f(dot(uv,wind.xy)-wind.z*t,dot(uv,crossWind));
  // Use the unwarped footprint so the pore mip does not fluctuate
  // with the fine distortion. Take derivatives before skipping clear water.
  let dx=dpdx(flow);
  let dy=dpdy(flow);
  let live=smoothstep(.15,.45,pressure);
  let mass=max(history,live)*(.74+.26*crest);
  let present=saturate(amount)*smoothstep(.04,.26,mass);
  if(present<=0.){return vec4f(0.);}
  let large=vec2f(.055,.107);
  let longScale=vec2f(.134,.59);
  let small=vec2f(.64,.81);
  let island=textureSampleGrad(froth,smp,flow*large,dx*large,dy*large).rg-.5;
  let curve=flow+vec2f(.22,.16)*island;
  let streak=textureSampleGrad(froth,smp,curve*longScale,dx*longScale,dy*longScale).rg-.5;
  let q=curve+.039*streak;
  let tuft=textureSampleGrad(froth,smp,q*small,dx*small,dy*small);
  let grain=textureSampleGrad(froth,smp,vec2f(q.x+q.y,q.y-q.x)*1.67+.024*tuft.rg,
    vec2f(dx.x+dx.y,dx.y-dx.x)*1.67,vec2f(dy.x+dy.y,dy.y-dy.x)*1.67);
  // Sample the mound toward the sun. A higher neighbour shades the
  // near side, and the difference vanishes in the coarser mip levels.
  let light=vec2f(dot(sun,wind.xy),dot(sun,crossWind));
  let uphill=textureSampleGrad(froth,smp,(q+.019*light)*small,dx*small,dy*small);
  let relief=(tuft.r-uphill.r)+.18*(uphill.b-tuft.b);
  let pixel=max(length(dx),length(dy));
  let resolved=1.-smoothstep(.12,1.8,pixel);

  // Compression fills the openings. As it relaxes, only the thicker
  // ridges survive, stretched into streaming patches by the wind.
  let film=.15-abs(tuft.g-.5);
  let pores=.5-tuft.b+.34*(tuft.a-.28);
  let fleck=.5-grain.b+.42*(grain.a-.28);
  let breakup=.58*island.x+mix(.66,.32,live)*streak.y+.46*(tuft.r-.5)
    +.89*film+.24*pores+.32*(grain.g-.5)+.14*fleck;
  let signal=amount*mass+breakup;
  let cover=present*smoothstep(.21,.89,signal)*saturate(.72+.16*live+.18*pores+.06*fleck);
  let tone=.98+.51*(tuft.r-.5)+.15*pores+.18*fleck+.29*(grain.r-.5)+.66*film;
  let air=present*smoothstep(.08,.76,amount*mass+.36*breakup+.18*island.y);
  return vec4f(cover*mix(.35,1.,resolved),tone,air*resolved,relief);
}`)
