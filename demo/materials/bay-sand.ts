import {texture} from 'three/tsl'
import type {Texture} from 'three/webgpu'

export function beachMaps(maps:Texture[]){
  const [pebbles,pebbleN,sandColor,sandBump]=maps.map(map=>texture(map))
  return {pebbles,pebbleN,linear:pebbles,...(sandColor?{sandColor,sandBump}:{})}
}

export const parameters=`,
    pebbles:texture_2d<f32>,pebbleN:texture_2d<f32>,linear:sampler`

// Two oblique gravel patches of different sizes. Blend across metre-scale
// lobes so the most distinctive stones never repeat in straight rows.
export const sediment=(high:boolean)=>`
  let uv1=p.xz*1.51+vec2f(.13*sin(.84*p.z),.09*cos(1.14*p.x));
  let uv2=vec2f(.68*p.x+.46*p.z,.68*p.z-.46*p.x)*1.43;
  let drift=smoothstep(.45,.55,a.r+.34*(b.g-.5));
  // Skip the two high-frequency gravel projections on the submerged
  // apron and dry dunes. Capture gradients before the divergent branch.
  let dx=dpdx(uv1);
  let dy=dpdy(uv1);
  let du=dpdx(uv2);
  let dv=dpdy(uv2);
  var stoneColor=vec3f(0.);
  var shingleBump=vec2f(0.);
  if(p.y>-.61 && p.y<1.43){
    stoneColor=mix(textureSampleGrad(pebbles,linear,uv1,dx,dy).rgb,textureSampleGrad(pebbles,linear,uv2,du,dv).rgb,drift);
    let bump1=textureSampleGrad(pebbleN,linear,uv1,dx,dy).xy*2.-1.;
    let bump2=textureSampleGrad(pebbleN,linear,uv2,du,dv).xy*2.-1.;
    shingleBump=mix(bump1,vec2f(.83*bump2.x+.56*bump2.y,.83*bump2.y-.56*bump2.x),drift);
  }
  let ridge=p.y+.22*(b.g-.5)+.09*(c.g-.5)-.063*cos(p.x*1.7);
  // Runoff scours gaps across the strandline. Sand gradually covers
  // the higher part of each deposit, leaving isolated stones exposed.
  let channel=.28*sin(1.63*p.x+.81*p.z)+.17*cos(2.3*p.z-.75*p.x);
  let deposit=smoothstep(.23,.7,.55*a.r+.45*b.r+channel+.33*(c.r-.5));
  let width=.35+.21*deposit+.19*(b.r-.5);
  let edge=abs(ridge-.29)+.12*(stoneColor.r-.28);
  let gravel=(1.-smoothstep(width-.09,width+.13,edge))*(.69+.31*deposit)*(1.-smoothstep(.45,.79,ridge));
  ${high?`
  // Below the berm, sand fills the space between finer gravel. On
  // the berm the large stones are individual meshes with cast shadows.
  let st=vec2f(.33*p.x+.14*p.z,.33*p.z-.14*p.x)+.069*(a.rg-.5);
  let grains=textureSample(sandColor,linear,st).rgb;
  let grit=textureSample(sandBump,linear,st).rg*2.-1.;
  let tint=mix(vec3f(1.96,1.99,2.09),vec3f(2.67,2.77,3.01),smoothstep(.18,.69,tide));
  let paleBed=grains*tint*(.77+.23*grain)*(1.-wrack);
  let humid=max(.48*damp,film);
  let saturated=mix(1.,.36,humid)*(1.+.52*smoothstep(.009,.27,depth));
  let fraction=gravel*(.21+.69*deposit)*(1.-smoothstep(.13,.47,ridge)*.69);
  let gritColor=mix(paleBed,stoneColor*vec3f(1.7,1.83,2.),fraction);
  let sand=gritColor*saturated;
  let detail=mix(vec2f(.92*grit.x+.39*grit.y,.92*grit.y-.39*grit.x)*.83,shingleBump*1.24,fraction);`:`
  let sediment=stoneColor*vec3f(1.19,1.24,1.27)+vec3f(.024,.021,.018);
  let dryGrains=sediment*mix(vec3f(1.),vec3f(.52,.53,.56),max(film,.57*damp));
  let sand=mix(plain,mix(dryGrains,sediment*.93,smoothstep(.012,.36,depth))*(.79+.21*grain),gravel);
  let detail=shingleBump*1.13*gravel;`}
  let sandNormal=vec3f(detail.x,0.,-detail.y);
`
