import {wgslFn} from 'three/tsl'

// Trace in the material grid where the displacement textures are defined.
// Compare *displaced* points along the projected solar direction. Looking
// only at height causes steep, horizontally folded crests to shadow themselves.
export const waveVisibility=wgslFn(`fn waveVisibility(
  uv:vec2f,here:vec3f,sun:vec3f,range:f32,
  swell:texture_2d<f32>,chop:texture_2d<f32>,smp:sampler
)->vec2f{
  let horizontal=length(sun.xz);
  if(horizontal<.001 || range>=240.){return vec2f(1.,0.);}
  let forward=sun.xz/horizontal;
  let slope=sun.y/horizontal;
  let texel=.5/f32(textureDimensions(swell,0).x);
  // Match the receiver mesh's footprint before widening for distant taps.
  let swellMip=log2(max(1.,range/(.35*512.)));
  let chopMip=log2(max(1.,range/(.35*64.)));
  var visibility=1.;
  var distance=.38;
  var wetLength=0.;
  var prevDistance=0.;
  var prevWet=0.;
  // From the nearest resolvable chop to about fifty metres. Soften the
  // horizon as the footprints diverge. Both bands have identical samplers.
  for(var i=0;i<15;i++){
    let q=uv+forward*distance;
    let a=textureSampleLevel(swell,smp,q/512.+texel,swellMip).xyz;
    let b=textureSampleLevel(chop,smp,q/64.+texel,max(chopMip,min(3.,log2(distance*.21)))).xyz;
    let delta=a+b-here;
    let along=distance+dot(delta.xz,forward);
    let separation=delta.y-slope*along;
    let penumbra=.065+.023*distance;
    let occlusion=smoothstep(-.01,penumbra,separation)*smoothstep(.05,.28,along);
    visibility=min(visibility,1.-occlusion);
    // Integrate the intercepted length along the ray. Do not count
    // backwards folds twice. Short paths through a thin lip transmit
    // more light than a wall of deep water.
    let wet=smoothstep(-.035,.055,separation)*smoothstep(0.,.12,along);
    let span=max(0.,along-prevDistance);
    wetLength+=.5*span*(wet+prevWet);
    if(span>0.){prevDistance=along;prevWet=wet;}
    if(wetLength>11. || slope*distance>12.){break;}
    distance*=1.415;
  }
  let fade=1.-smoothstep(96.,240.,range);
  // Fade the blocked fraction alone. Shortening the path with distance
  // would turn a thick wall into a translucent crest near the cutoff.
  return vec2f(mix(1.,visibility,fade),min(12.,wetLength/horizontal));
}`)
