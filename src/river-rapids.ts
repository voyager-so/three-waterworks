import {wgsl,wgslFn} from 'three/tsl'
import {swashWGSL} from './coast/swash.js'
import {riverEnd} from './river-layout.js'

// The Froude number sets the response to a change of slope. A rising
// stage facing the stream is a standing jump. Fast water running down
// the back is a smooth tongue unless it carries air out of the roller.
// The visual displacement never changes depth in the hydraulic buffers.
export const rapidLift=wgslFn(`fn rapidLift(p:vec2f,s:vec4f,c:vec4f,trail:vec4f,grid:vec4f,
    t:f32,grade:f32,froth:texture_2d<f32>,smp:sampler)->vec4f{
  let h=max(0.,s.w);
  let v=c.yz/max(.045,c.x);
  let speed=length(v);
  let flow=v/max(.12,speed);
  let fr=speed*inverseSqrt(9.81*max(.06,h));
  let face=dot(flow,s.yz+vec2f(0.,grade));
  let wet=smoothstep(.012,.094,h)*(1.-riverEndFade(p.y,grid,2.,0.));
  let jump=smoothstep(.025,.29,face)*smoothstep(.32,1.02,fr);
  let bore=smoothstep(.91,2.33,fr)*smoothstep(.03,.27,-face)*(1.-smoothstep(.21,.65,h));
  let roll=wet*max(jump,max(bore,trail.w*smoothstep(.17,.68,fr)));
  // The jump stays at the obstacle while its crest travels with the
  // water, including on a return current or a cross-channel surge.
  let cycle=t*.94+.093*p.y;
  let age=fract(cycle+vec2f(0.,.5))-.5;
  let drift=v/(.94+.18*speed);
  let a=.19*(p-drift*age.x)+fract(floor(cycle)*vec2f(.347,.732));
  let b=.28*(p-drift*age.y)+fract(floor(cycle+.5)*vec2f(.628,.217));
  let crest=textureSampleLevel(froth,smp,a,0.).r;
  let noise=textureSampleLevel(froth,smp,b,0.).g;
  let pillow=clamp(.65+1.49*(mix(crest,noise,smoothstep(0.,.5,abs(age.x)))-.5),.14,1.48);
  let upstream=wet*jump*min(.14,.39*h);
  let lift=roll*min(.23,h*.67)*pillow+upstream+wet*bore*min(.18,h);
  return vec4f(lift,roll,wet*bore,wet*jump);
}`,[riverEnd])

// Resolve the disturbed normal against the raised triangles. Combine
// two material phases so a wrapping parcel contributes zero at reset.
export const rapidWaves=(silt:boolean)=>wgslFn(`fn rapidWaves(p:vec3f,s:vec4f,wave:vec4f,air:vec4f,
    flow:vec2f,t:f32,froth:texture_2d<f32>,smp:sampler)->vec4f{
  let cycle=t*1.83;
  let age=fract(cycle+vec2f(0.,.5))-.5;
  let drift=flow/(1.83+.12*length(flow));
  let u=fract(floor(cycle)*vec2f(.433,.627));
  let v=fract(floor(cycle+.5)*vec2f(.717,.328)+.37);
  let a=textureSample(froth,smp,.96*(p.xz-drift*age.x)+u).rg-.5;
  let b=textureSample(froth,smp,.96*(p.xz-drift*age.y)+v).rg-.5;
  let fold=mix(a,b,smoothstep(.0,.5,abs(age.x)));
  let n=cross(dpdx(p),dpdy(p));
  let slope=-n.xz*sign(n.y)/max(1.e-8,abs(n.y));
  let disturbed=air.y*clamp(slope-s.yz,vec2f(-.71),vec2f(.71));
  let wet=smoothstep(.006,.06,s.w);
  ${silt?`
  // Retain the short wind chop across steep faces as well as troughs.
  let facets=(wave.yz-s.yz)*.86+fold*(.34+.18*air.y);
  return vec4f(wave.x,s.yz+.42*disturbed+wet*facets,wave.w);
  `:`
  let ripple=(wave.yz-s.yz)*(.58+.47*air.y)+(.17+.48*air.y)*fold*wet;
  // The accelerating tongue above a jump is stretched smooth. Only
  // downstream of the lip do the slopes break into short facets.
  let descent=-dot(s.yz,flow)/max(.16,length(flow));
  let tongue=smoothstep(.036,.20,descent)*smoothstep(.91,2.54,length(flow))*(1.-air.y);
  return vec4f(wave.x,s.yz+.63*disturbed+ripple*(1.-.79*tongue),wave.w);
  `}
}`)

export const rapidLight=(silt:boolean)=>wgslFn(`fn rapidLight(p:vec3f,h:f32,flow:vec2f,trail:vec4f,air:vec4f,
    wave:vec4f,t:f32,base:vec3f,deep:vec3f,sun:vec3f,key:vec3f,exposure:f32,amount:f32,
    froth:texture_2d<f32>,smp:sampler,tile:texture_2d<f32>,linear:sampler)->vec3f{
  let cycle=t*1.48;
  let age=fract(cycle+vec2f(0.,.5))-.5;
  let blend=1.-smoothstep(0.,.5,abs(age.x));
  let speed=length(flow);
  // Surface return over the roller opposes the depth-averaged current.
  let overturn=smoothstep(.18,.87,air.w)*smoothstep(.15,.73,trail.w+.46*air.y);
  let advect=flow*(1.-1.53*overturn)/(1.48+.14*speed);
  let drift=trail.yz-p.xz;
  let q=p.xz+.26*drift/(1.+length(drift))-flow*(.57*air.x/(1.+speed));
  let wet=smoothstep(.004,.078,h);
  let edge=1.-smoothstep(.009,.16,h);
  let young=max(air.y,trail.w);
  let churn=saturate(.86*air.y+.45*air.z+.34*air.w);
  let rim=edge*smoothstep(.49,2.61,speed);
  let breaking=smoothstep(.16,.58,length(wave.yz))*smoothstep(1.1,3.4,speed);
  let seam=smoothstep(.18,.85,length(drift))*.21*smoothstep(.04,.43,trail.x);
  ${silt?`
  // A thin mobile film between jumps exposes the reflected sky in
  // its holes. The exposed edges of the bore collect a deeper raft.
  let jump=saturate(.83*air.w+.64*air.z+.41*breaking);
  let mass=wet*max(.38*trail.x+.67*seam,.38*churn+.46*jump);
  let dx=dpdx(q);
  let dy=dpdy(q);
  let pixel=max(length(dx),length(dy));
  var cells=vec4f(0.);
  for(var i=0;i<2;i++){
    let phase=select(0.,.5,i==1);
    // Limit stretching on the fast side of a hydraulic jump.
    let slip=advect/(1.+.69*air.y+.47*air.w);
    let uv=q-slip*age[i]+fract(floor(cycle+phase)*vec2f(.618,.372))*8.;
    // Stretch along the local current over a short footprint. Filtering
    // around uv avoids rotating the texture when an eddy changes heading.
    let span=.046*flow/max(1.8,speed);
    let fold=textureSampleGrad(froth,smp,.31*uv,.31*dx,.31*dy).rg-.5;
    let st=(uv+.27*fold)*.23;
    let center=textureSampleGrad(tile,linear,st,.23*dx,.23*dy);
    let a=textureSampleGrad(tile,linear,st-span*.31,.23*dx,.23*dy);
    let b=textureSampleGrad(tile,linear,st+span*.31,.23*dx,.23*dy);
    let wall=min(center.r,.41*center.r+.59*min(a.r,b.r));
    let lace=.71*wall+.29*center.g;
    let bead=center.a-.47*center.b;
    cells+=select(blend,1.-blend,i==1)*vec4f(lace,fold,bead);
  }
  let aa=.126+min(.14,1.56*pixel);
  let load=.48*mass+.18*jump+.23*rim;
  let gap=load+.38*cells.y+.25*cells.z+.11*cells.w-cells.x;
  let sheet=smoothstep(-aa,aa,gap)*smoothstep(.01,.21,mass);
  let beads=smoothstep(.09,.64,cells.w)*smoothstep(-.29,.0,gap);
  let mat=vec4f(.84*max(sheet,beads),.47*cells.z+.31*cells.w,.38*sheet,cells.w);
  `:`
  let mass=wet*max(.74*trail.x+seam,.87*churn+.21*breaking);
  let mat=washSheet(q,advect*age.x,advect*age.y,blend,mass,young,rim,cycle,sun.xz,
    froth,smp,tile,linear);
  `}
  let relief=clamp(mat.y,-.53,.57);
  let cover=saturate(amount*mat.x)*wet;
  let depth=saturate((.54*mass+.37*young)*(.57+.83*wave.x+.31*relief))*wet;
  let n=normalize(vec3f(-wave.y,1.,-wave.z));
  let light=saturate(dot(sun,n)+.67*relief);
  let shade=clamp(.79+relief+.47*air.x,.37,1.2);
  let pigment=deep/(.4+max(deep.x,max(deep.y,deep.z)));
  let white=(vec3f(.37,.4,.45)+.57*pigment+key*exposure*(.29+.84*light))*shade;
  // Thin caps pass the colour of the bubble cloud. Open patches
  // between them still reflect the banks and the sky.
  let scatter=(.14+pigment)*(.37+.78*exposure);
  let cloud=mix(base,scatter,saturate(amount*depth));
  let open=cloud*(1.-.25*mat.z*saturate(amount));
  return mix(open,white,cover*(.54+.43*smoothstep(.14,.87,cover+.37*relief)));
}`,[wgsl(swashWGSL)])
