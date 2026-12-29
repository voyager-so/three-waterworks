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

// Whitecaps are born on compressed crests. The residue stays on the
// moving parcels, while sparse wind rows cross successive wave trains.
fn whitecapCover(uv:vec2f,world:vec2f,wind:vec3f,t:f32,pressure:f32,history:f32,crest:f32,amount:f32,
    froth:texture_2d<f32>,cells:texture_2d<f32>,smp:sampler,sun:vec2f,young:f32,spill:f32)->vec4f{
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
  // Long, meandering convergence lines in horizontal metres. Filter
  // across a row independently of the footprint along its length.
  let across=vec2f(-wind.y,wind.x);
  let surface=mix(uv,world,.36);
  let flow=vec2f(dot(surface,wind.xy)-t*wind.z,dot(surface,across));
  let width=length(vec2f(dpdx(flow.y),dpdy(flow.y)));
  let bend=saltNoise(flow*vec2f(.18,.25))-.5;
  let lane=saltNoise(vec2f(flow.x*.052,(flow.y+.71*bend)*1.67));
  let rows=(1.-spill)*gale*smoothstep(.76,.96,lane)*(1.-smoothstep(.05,.21,width));
  let strength=amount*onset;
  if(strength*(fresh+residue+rows)<=0.){return vec4f(0.);}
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
  let trail=residue*smoothstep(-edge,edge,.45+.22*residue+lace);
  let line=rows*saturate(.39+1.85*island.y+eddy.x+.32*speck);
  // The shoreline bubble atlas carries large voids in R and smaller
  // cavities in G. Keep their rims in the foam even at full pressure.
  // As a breaker subsides only the narrowest walls survive.
  let rim=.69+.09*fresh+.23*pore+.27*speck-dot(beads.rg,vec2f(.63,.59))-.19*mat.g;
  let strands=smoothstep(-edge,edge,rim);
  let matting=live+.36*trail+mix(.13,.24,young)*line;
  let broken=(1.12*live+.58*trail+.54*line)*mix(.49,strands,resolved);
  let cover=saturate(strength*mix(matting,broken,breaking))*saturate(.86+.22*pore+.23*speck);
  let tone=.86+.24*fresh+.29*eddy.x+.23*pore+.21*speck;
  let air=saturate(strength*(.19*fresh+.37*residue+.05*line))*(.65+.48*island.y);
  let relief=dot(lit.rg-mat.rg,vec2f(.52,.38))+.29*pore+.2*speck;
  return vec4f(cover*mix(.32+.52*breaking,1.,resolved),tone,air*resolved,relief);
}`)

// Coherent spilling water, then a perforated raft of bubbles. The head
// moves over the material parcels, while the raft slips downwind slowly.
export const spilling=wgsl(`
fn spillingCap(uv:vec2f,wind:vec3f,t:f32,foam:f32,pressure:f32,small:vec4f,roller:vec4f,
    shade:f32,froth:texture_2d<f32>,smp:sampler,cells:texture_2d<f32>)->vec4f{
  let dx=dpdx(uv);
  let dy=dpdy(uv);
  let pixel=max(length(dx),length(dy));
  let normal=vec2f(-wind.y,wind.x);
  let axis=mat2x2f(vec2f(wind.x,normal.x),vec2f(wind.y,normal.y));
  let flow=axis*uv-vec2f(wind.z*t,0.);
  let broad=textureSampleGrad(froth,smp,uv*.044,dx*.044,dy*.044).rg-.5;
  // Narrow, parallel convergence lines. Only a small, slowly
  // varying crosswind deflection, independent of the bubble pattern.
  let bend=.17*(saltNoise(flow*vec2f(.064,.31))-.5);
  let drift=flow+vec2f(0.,bend+.071*broad.r);
  let rows=vec2f(.024,.17);
  let row=textureSampleGrad(froth,smp,drift*rows,(axis*dx)*rows,(axis*dy)*rows).rg;
  let lanes=vec2f(.064,.91);
  let filaments=textureSampleGrad(froth,smp,drift*lanes,(axis*dx)*lanes,(axis*dy)*lanes).rg;
  let line=smoothstep(.55,.73,.56*row.r+.44*filaments.g);
  let curl=textureSampleGrad(froth,smp,uv*.197+broad*.14,dx*.197,dy*.197).rg-.5;
  let point=uv+.57*broad+.22*curl;
  let eddy=textureSampleGrad(froth,smp,point*.64,dx*.64,dy*.64);
  let grain=textureSampleGrad(cells,smp,point*.43+.043*eddy.rg,dx*.43,dy*.43);
  let pore=.54-grain.b+.37*(grain.a-.3);
  let broken=broad.x+.89*curl.y+.67*(eddy.r-.5)+.29*pore-.12*grain.r;
  let raft=smoothstep(.24,.85,.59*row.g+.41*eddy.r+.67*curl.x+.17*pore);
  let edge=.074+min(.26,pixel);
  let head=saturate(roller.x+.25*pressure);
  let cover=smoothstep(-edge,edge,head-.56+broken);
  let trail=smoothstep(-edge,edge,roller.y*.65+.64*row.g+.52*filaments.r+broken-1.03);
  let ribs=smoothstep(.38,.75,.48*filaments.r+.52*eddy.g+.37*pore);
  let breaks=smoothstep(.37,.72,.54*eddy.r+.46*row.g+.17*broad.y);
  let veins=line*(.12+.81*ribs)*(.32+.68*raft)*(.11+.89*breaks);
  let film=saturate(head*1.55)*cover+.48*roller.y*trail+.45*veins;
  // Broken cell walls over the moving foam head. Filter the lace
  // away when a pixel covers more than one bubble cluster.
  let ridge=smoothstep(.14,.4,grain.b-.33*grain.r+.24*(grain.g-.5));
  let lace=head*(1.-smoothstep(.035,.24,pixel));
  let white=saturate(foam*film)*saturate(.82+.49*pore+.31*(eddy.g-.5)+.16*raft-.48*ridge*lace);
  let air=saturate(foam*(roller.y*(.26+.7*smoothstep(-.35,.54,broken))+.065*line*raft));
  let relief=.54+.33*roller.z+.49*eddy.r+.38*pore+.63*curl.x-.63*shade
    +lace*(.61*grain.g-.69*ridge);
  return vec4f(max(white,.61*small.x),relief,air,.38*small.w+.55*pore);
}`)
