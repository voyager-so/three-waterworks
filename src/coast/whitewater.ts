// The carried field sets the footprint of each raft. Cut holes in it
// with material coordinates from the same columns, without restarting a
// pair of texture phases. Resolve the final mm-scale pores only up close.
export const whitewaterWGSL=(direction:number)=>`
fn shoreFoam(p:vec2f,a:vec4f,sheet:vec4f,clot:vec4f,weight:f32,pitch:f32,h:f32,
    sun:vec2f,froth:texture_2d<f32>,smp:sampler,cells:texture_2d<f32>,linear:sampler)->vec4f{
  // Parcels compress in the direction of wave travel on crossing
  // the jump. Pre-stretch in material space, leaving paths unchanged.
  let axis=vec2f(${Math.cos(direction)},${Math.sin(direction)});
  let parcel=p-a.yz;
  let label=parcel-.16*axis*dot(axis,parcel);
  let dx=dpdx(label);
  let dy=dpdy(label);
  let pixel=max(length(dx),length(dy));
  // Give the clear tongue a little lead on the bubbly rim. Let the
  // slower sheet drain off the stones once the lip has passed.
  let lip=smoothstep(.003,.011,h)*(1.-smoothstep(.012,.026,h))*smoothstep(.016,.19,a.x);
  let surge=max(pitch,smoothstep(.24,.85,a.w));
  let mass=mix(a.x,1.-exp(-.43*clot.r),weight);
  let load=max(mass,.34*sheet.x);
  if(load+surge+lip<.004){return vec4f(0.);}
  let island=textureSampleGrad(froth,smp,.128*label,.128*dx,.128*dy).rg-.5;
  let eddy=textureSampleGrad(froth,smp,.51*label+.065*island,.51*dx,.51*dy).rg-.5;
  // Warp the rafts more than the small bubbles. Surface tension keeps
  // the rims round even as the sheet is torn into strands.
  let q=(label+.046*island+.009*eddy)*.202;
  let holes=textureSampleGrad(cells,linear,q,.146*dx,.146*dy);
  let up=textureSampleGrad(cells,linear,q+.0028*sun,.177*dx,.177*dy);
  let turn=mat2x2f(.8,.6,-.6,.8)*.393;
  // Let carried folds interrupt the smaller pores before they can
  // stretch into continuous lines in the return flow.
  let beads=textureSampleGrad(cells,linear,.024*sheet.yz+turn*label,.69*turn*dx,.69*turn*dy);
  let voids=dot(holes.rg,vec2f(.48,.28))+dot(beads.rg,vec2f(.21,.1));
  let pore=.56-holes.b+.82*(holes.a-.21);
  let rim=.55-beads.b+.79*(beads.a-.23);
  let relief=dot(up.rg-holes.rg,vec2f(.47,.28))+.56*pore+.53*rim+.46*eddy.x;
  let tuft=weight*(clot.a+.38*(clot.g-clot.r)/sqrt(.31+clot.r));
  let film=smoothstep(.027,.19,h);
  let wake=(.51*load+.28*sheet.x+.18*tuft+.34*a.x)*mix(.39,1.,film);
  let noise=.81*island.x+.49*eddy.y+.24*pore+.17*rim;
  let height=max(wake+.52*surge*film,.99*lip)+noise-voids-.27;
  let aa=.022+min(.27,3.8*pixel);
  // The last film transmits the bed between the beads.
  let thin=mix(.61+.33*pore+.26*rim,1.,film);
  let cover=thin*smoothstep(-aa,aa,height)*smoothstep(.021,.175,load+surge+lip)*smoothstep(.002,.012,h);
  let shelter=saturate(.68*sheet.z+.67*(holes.r-up.r));
  let tone=.67*sheet.y+relief+.38*clamp(height,-.34,.27)-.33*shelter;
  return vec4f(cover,tone,shelter,saturate(.63*sheet.w+.38*cover+.71*surge));
}`
