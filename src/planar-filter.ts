import { wgsl } from 'three/tsl'

// xy = mirror UV, z = coverage, w = LOD. Limit folds of the distorted
// footprint, then combine its extent in mirror texels with the roughness
// cone. Leave enough room at the border for the coarser trilinear tap.
export const planarFilter=wgsl(`
fn planarTap(st:vec2f,shift:vec2f,size:vec2f,width:f32,weight:f32)->vec4f{
  let dx=dpdx(shift)*size;
  let dy=dpdy(shift)*size;
  let bend=max(dot(dx,dx),dot(dy,dy));
  let gain=inverseSqrt(1.+.015*bend+95.*dot(shift,shift));
  let uv=st+gain*shift;
  let cone=size.y*(.0018+.085*min(width,.25));
  let radius=sqrt(1.+cone*cone+bend*gain*gain);
  let margin=min(uv,1.-uv)-radius/size;
  let edge=smoothstep(0.,.042,min(margin.x,margin.y));
  return vec4f(saturate(uv),weight*edge,log2(radius));
}`)
