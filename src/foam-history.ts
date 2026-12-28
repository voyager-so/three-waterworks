import {wgslFn} from 'three/tsl'

// The interaction solver owns the transport and determines when air enters
// the water. New foam and lingering bubbles have different residence times.
// The two middle channels store displacement in metres, not world positions.
export const transportTerms=(moving:boolean)=>`
  let p = vec2f(coord) * grid.x - vec2f(32.)${moving?" + origin":""};
  let dt = grid.y;
  let ratio = grid.z;
  let divergence = cell.y - west.y + cell.z - south.z;
  let h = cell.x - 0.9 * ratio * divergence;
  let compress = max(0., -divergence/grid.x);

  // A weak, divergence-free drift stretches old foam even after the wave
  // passes. Upwind transport is convex under the CPU step-size bound.
  let drift = vec2f(cos(1.7*p.y+t*0.61), sin(1.2*p.x-t*0.72)) * 0.30;
  let v = 0.5 * (cell.yz + vec2f(west.y,south.z)) + drift;
  let birth = dt * 1.4 * smoothstep(0.68,2.4,compress) * smoothstep(0.05,0.19,h);
`

export const seedFoam=wgslFn(`fn seedFoam(old:vec4f,prev:f32,now:f32)->vec4f{
  let addition=max(0.,now-prev);
  return vec4f(min(1.,old.x+addition),old.yz,min(1.,old.w+.78*addition));
}`)

export const carryFoam=(moving:boolean)=>wgslFn(`fn carryFoam(
  i:u32,n:u32,grid:vec4f,shore:f32,t:f32,cell:vec4f,west:vec4f,south:vec4f,
  air:vec4f,xm:vec4f,xp:vec4f,zm:vec4f,zp:vec4f${moving?",origin:vec2f":""}
)->vec4f{
  let coord=vec2u(i%n,i/n);
  if(shore<0. || any(coord==vec2u(0u)) || any(coord==vec2u(n-1u))){return vec4f(0.);}
  ${transportTerms(moving)}
  let f=v*ratio;
  let carried=air+abs(f.x)*(select(xp,xm,f.x>0.)-air)+abs(f.y)*(select(zp,zm,f.y>0.)-air);
  // D(p - offset)/Dt would be zero without relaxation. Relax as old
  // patches disappear so labels cannot grow without bound in a steady jet.
  let offset=(carried.yz+dt*v)*exp(-.65*dt);
  let fresh=saturate((carried.x+birth)*exp(-2.16*dt));
  let airBelow=saturate((carried.w+.78*birth)*exp(-.29*dt));
  return vec4f(fresh,offset,airBelow);
}`)

// A warped hexagonal lattice avoids a 3x3 Voronoi search. Different bubble
// radii, missing cells and pixel-width filtering break up the packing.
export const bubbleWGSL=`
fn airRings(st:vec2f,pixel:f32)->vec2f{
  let unit=vec2f(1.,1.73205);
  let scaled=st/unit;
  let a=(fract(scaled)-.5)*unit;
  let b=(fract(scaled+.5)-.5)*unit;
  let q=select(a,b,dot(a,a)<dot(b,b));
  let h=waterHash(floor((st-q)*2.+.1));
  let r=.12+.28*h;
  let d=length(q);
  let w=max(.03,.48*pixel);
  let body=1.-smoothstep(r-w,r+w,d);
  let rim=1.-smoothstep(.0,w+.063,abs(d-r));
  let light=.58-.36*dot(q,vec2f(.71,.71))/max(.001,d);
  return vec2f(body,rim*light)*smoothstep(.13,.32,h)*(1.-smoothstep(.19,.78,pixel));
}`
