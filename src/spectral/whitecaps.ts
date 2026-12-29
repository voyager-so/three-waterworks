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

// Whitecaps are born on compressed crests and decay on moving parcels.
fn whitecapCover(uv:vec2f,wind:vec3f,pressure:f32,history:f32,crest:f32,amount:f32,
    froth:texture_2d<f32>,cells:texture_2d<f32>,smp:sampler,sun:vec2f,young:f32)->vec4f{
  let dx=dpdx(uv);
  let dy=dpdy(uv);
  let pixel=max(length(dx),length(dy));
  let resolved=1.-smoothstep(.12,1.8,pixel);
  // Callaghan et al. (2008), eqs. 1–2, percent converted to
  // fraction. Blend the overlapping fits and stop at the last bin.
  let u=min(23.09,40.*wind.z);
  let low=max(0.,u-3.7);
  let high=u+1.98;
  let fraction=mix(.0000318*low*low*low,.00000482*high*high*high,smoothstep(9.25,11.25,u));
  // Calibrate the area of eligible parcels, not the brightness of
  // every breaker. In stronger seas smaller compressions can spill.
  let onset=smoothstep(.00005,.0023,fraction);
  let spread=.88*sqrt(fraction)+.07*smoothstep(.039,.062,fraction);
  let gale=smoothstep(.31,.53,wind.z);
  let breaking=young*gale;
  let compressed=smoothstep(max(.012,.235-1.01*spread),max(.085,.51-1.41*spread),pressure);
  // Short waves can break in a trough even below mean sea level.
  let fresh=compressed*mix(smoothstep(.12,.54,crest),1.,.88*breaking);
  let residue=smoothstep(.13,.82,history);
  let strength=amount*onset;
  if(strength*(fresh+residue)<=0.){return vec4f(0.);}
  // Isotropic air pockets. Displacement shears the patch naturally,
  // without scaling any of its axes along the wind or wave face.
  // Include the distance a breaking lip travels during an exposure.
  // Filter detail in physical units before thresholding the bubble mat.
  let blur=mix(.009,.011,young)*gale;
  let du=vec2f(length(dx)+blur,0.);
  let dv=vec2f(0.,length(dy)+blur);
  let island=textureSampleGrad(froth,smp,uv*.13,du*.13,dv*.13).rg-.5;
  let q=uv+.22*island;
  let eddy=textureSampleGrad(froth,smp,q*.51,du*.51,dv*.51).rg-.5;
  let warp=q+.074*eddy;
  let mat=textureSampleGrad(cells,smp,warp*.25,du*.25,dv*.25);
  let turn=mat2x2f(.8,.6,-.6,.8)*(.93+.58*breaking);
  let beads=textureSampleGrad(cells,smp,turn*warp,turn*du,turn*dv);
  let lit=textureSampleGrad(cells,smp,(warp+.012*sun)*.25,du*.25,dv*.25);
  let pore=.57-mat.b+.55*(mat.a-.27);
  let speck=.57-beads.b+.57*(beads.a-.27);
  let holes=dot(mat.rg,vec2f(.53,.33))+dot(beads.rg,vec2f(.2,.16));
  // A crest can be fully compressed without being a solid sheet.
  // Leave broad holes between clusters and finer gaps inside each.
  let lace=1.07*island.x+.82*eddy.y+.25*pore+.21*speck-holes;
  let edge=.085+min(.21,1.7*(pixel+blur));
  let fragment=gale*(mix(.04,.17,young)+mix(.17,.34,young)*eddy.x+.34*island.y-.86*speck-.65*pore);
  let live=fresh*smoothstep(-edge,edge,.18+.55*fresh+lace-fragment);
  let trail=residue*smoothstep(-edge,edge,.45+.22*residue+lace+.57*gale*island.y);
  // The shoreline bubble atlas carries large voids in R and smaller
  // cavities in G. Keep their rims in the foam even at full pressure.
  // As a breaker subsides only the narrowest walls survive.
  let rim=.69+.09*fresh+.23*pore+.27*speck-dot(beads.rg,vec2f(.63,.59))-.19*mat.g;
  let strands=smoothstep(-edge,edge,rim);
  let matting=live+.36*trail;
  let broken=(1.12*live+.58*trail)*mix(.49,strands,resolved);
  let cover=saturate(strength*mix(matting,broken,breaking))*saturate(.86+.22*pore+.23*speck);
  let tone=.86+.24*fresh+.29*eddy.x+.23*pore+.21*speck;
  let air=saturate(strength*(.19*fresh+.37*residue))*(.65+.48*island.y);
  let relief=dot(lit.rg-mat.rg,vec2f(.52,.38))+.29*pore+.2*speck;
  return vec4f(cover*mix(.32+.52*breaking,1.,resolved),tone,air*resolved,relief);
}`)

// Turn the two transported films into optical thickness. Small voids
// merge into larger openings as the dense fraction drains away.
export const spilling=wgsl(`
fn spillingCap(uv:vec2f,wind:vec3f,foam:f32,pressure:f32,small:vec4f,roller:vec4f,
    film:vec2f,shade:f32,sun:vec2f,froth:texture_2d<f32>,smp:sampler,cells:texture_2d<f32>)->vec4f{
  let dx=dpdx(uv);
  let dy=dpdy(uv);
  let pixel=max(length(dx),length(dy));
  let detail=1.-smoothstep(.09,.65,pixel);
  let mass=roller.y;
  let fresh=roller.w;
  let drainage=max(0.,mass-fresh);
  // Vary the width of the shelter behind each crest. Short wind sea
  // wrinkles the footprint, the moving mesh compresses it at the lip.
  let flow=mat2x2f(wind.x,-wind.y,wind.y,wind.x);
  let q=flow*uv;
  let broad=textureSample(froth,smp,uv*.057).rg-.5;
  let raftUV=q*vec2f(.062,.23)+.045*broad;
  let tuft=textureSample(froth,smp,raftUV).rg-.5;
  let threads=textureSample(froth,smp,q*vec2f(.23,.84)+.024*tuft+.061*broad).rg-.5;
  // Sample pores directly on the parcel. Warping their coordinates by
  // unfiltered high frequencies folds the rims into long bright contours.
  let poreUV=q*vec2f(.29,.48);
  let grain=textureSample(cells,smp,poreUV);
  let lit=textureSample(cells,smp,poreUV+.012*(flow*sun));
  let pores=dot(grain.rg,vec2f(.57,.32));
  let rim=dot(lit.rg-grain.rg,vec2f(.48,.29));
  let fine=.5-grain.b+.43*(grain.a-.24);
  let supply=mix(.32,film.x,detail);
  let thickness=mass*(.43+.43*supply)+.36*fresh+.125*roller.x+.14*film.y*detail;
  let tear=.63*broad.r+1.12*tuft.g+.74*threads.r+.43*(supply-.3);
  let load=thickness*(1.+tear)-(.22+.48*drainage)*pores;
  let body=smoothstep(.13,.91,load);
  let lace=smoothstep(.12,.43,load+.12*threads.y)*(1.-smoothstep(.21,.68,pores));
  // Thin films still catch skylight after the dense fraction drains.
  // Stretch the surviving walls downwind, with breaks where the short
  // waves pull the film apart. Never seed a streak on empty water.
  let gale=smoothstep(.43,.68,wind.z);
  let strand=textureSample(froth,smp,q*vec2f(.074,.49)+.12*broad+.041*tuft).rg-.5;
  let remnant=saturate(1.46*drainage+.37*film.x);
  let gaps=.58*tuft.x+.41*threads.g+.62*broad.g+.43*(supply-.3);
  let streak=smoothstep(.06,.53,strand.x+.65*gaps+.24*threads.r+.23*fine);
  let web=smoothstep(.14,.61,gaps+.47*threads.r+.27*strand.y)*(1.-.81*pores);
  let trail=gale*detail*remnant*(.22*streak+.58*web);
  let coverage=body+(1.-body)*max(.53*lace*detail,trail);
  let dense=saturate(coverage*(.83+.23*fresh+.13*fine));
  let white=max(foam*dense,small.x*mix(.21,.63,smoothstep(.16,.54,pressure)));
  let shadow=max(0.,tuft.y-broad.y)*.26+.48*shade;
  let tone=.49+.34*smoothstep(0.,.19,trail)+.31*body+.19*fresh+.44*tuft.x+.31*threads.g+.32*fine+.61*rim-shadow;
  let bubbles=.56*fresh+.15*supply*mix(mass,fresh,gale)+.15*drainage*(1.-gale);
  let air=saturate(foam*bubbles*(.88+.48*broad.y+.32*tuft.x));
  return vec4f(saturate(white),tone,air,.65*rim+.26*fine+.27*threads.y-.39*shade);
}`)
