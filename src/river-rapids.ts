import {wgsl,wgslFn} from 'three/tsl'
import {carriedWGSL} from './carried-foam.js'
import {riverEnd} from './river-layout.js'

export const patches=wgsl(carriedWGSL)

// The Froude number sets the response to a change of slope. A rising
// stage facing the stream is a standing jump. Fast water running down
// the back is a smooth tongue unless it carries air out of the roller.
// The visual displacement never changes depth in the hydraulic buffers.
export const rapidLift=wgslFn(`fn rapidLift(p:vec2f,s:vec4f,c:vec4f,trail:vec4f,grid:vec4f,
    grade:f32,region:vec4f,field:texture_2d<f32>,linear:sampler)->vec4f{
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
  let st=(p-region.xy)/32.;
  let cap=patchAt(p,region,field,linear);
  let clump=cap.r/(.84+cap.r);
  let pillow=clamp(.62+patchWeight(st)*(.62*cap.a+.32*clump-.24),.24,1.21);
  let upstream=wet*jump*min(.14,.39*h);
  let lift=roll*min(.23,h*.67)*pillow+upstream+wet*bore*min(.18,h);
  return vec4f(lift,roll,wet*bore,wet*jump);
}`,[riverEnd,patches])

// Resolve the disturbed normal against the raised triangles.
export const rapidWaves=(silt:boolean,curved=false)=>wgslFn(`fn rapidWaves(p:vec3f,s:vec4f,wave:vec4f,air:vec4f,
    flow:vec2f,region:vec4f,field:texture_2d<f32>,linear:sampler)->vec4f{
  let st=(p.xz-region.xy)/32.;
  let a=patchAt(p.xz,region,field,linear).a;
  let b=patchAt(p.xz+vec2f(.031,-.047),region,field,linear).a;
  let c=patchAt(p.xz+vec2f(-.047,-.031),region,field,linear).a;
  let fold=clamp(vec2f(a-b,a-c),vec2f(-.75),vec2f(.75))*1.13*patchWeight(st);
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
  return vec4f(wave.x,s.yz+${curved?'.08':'.63'}*disturbed+ripple*(1.-.79*tongue),wave.w);
  `}
}`,[patches])

export const rapidLight=(silt:boolean)=>wgslFn(`fn rapidLight(p:vec3f,h:f32,flow:vec2f,trail:vec4f,air:vec4f,
    wave:vec4f,eye:vec3f,base:vec3f,deep:vec3f,sun:vec3f,key:vec3f,exposure:f32,amount:f32,
    region:vec4f,field:texture_2d<f32>,linear:sampler)->vec3f{
  let wet=smoothstep(.004,.078,h);
  let churn=saturate(.86*air.y+.45*air.z+.34*air.w);
  let mass=max(trail.x,.77*churn);
  ${silt?`
  // Silt stains the aging foam. Average optical mass across the sheet
  // and resolve separate wet edges on either side of the current.
  let back=flow/max(.21,length(flow));
  let side=vec2f(back.y,-back.x);
  let m=patchAt(p.xz,region,field,linear);
  let a=patchAt(p.xz+.123*back,region,field,linear);
  let b=patchAt(p.xz-.169*back,region,field,linear);
  let c=patchAt(p.xz+.096*side,region,field,linear);
  let d=patchAt(p.xz-.096*side,region,field,linear);
  let avg=.32*m+.17*(a+b+c+d);
  let age=avg.b/max(.01,avg.r);
  let weight=patchWeight((p.xz-region.xy)/32.);
  let close=1.-smoothstep(.004,.025,length(fwidth(p.xz)));
  let textureHeight=(m.g-m.r)/(.38+m.r);
  let raft=m.a+.37*(m.a-avg.a)+(.085+.12*close)*textureHeight;
  let grain=close*(m.r-avg.r)/(.43+avg.r);
  let tuft=raft+.11*avg.r/(.58+avg.r)+.062*grain;
  let coverage=mix(.52*mass,smoothstep(.25,.397,tuft+.158*churn-.241*age),weight);
  let foam=saturate(amount*wet*(coverage+.11*churn));
  let n=normalize(vec3f(-wave.y,1.,-wave.z));
  let v=normalize(eye-p);
  let lit=saturate(dot(sun,n));
  let slope=((a.g-b.g)*dot(sun.xz,back)+(c.g-d.g)*dot(sun.xz,side))/(.68+avg.r);
  let recess=weight*(.24*textureHeight+.26*(m.a-avg.a)+.14*close*grain);
  let shelter=weight*clamp(.16*slope,-.19,.23);
  let gloss=pow(saturate(dot(reflect(-v,n),sun)),157.);
  let cream=mix(vec3f(.83,.749,.617),vec3f(.32,.219,.143),saturate(1.06*age+.12-.23*churn-.2*textureHeight));
  let sheet=cream*(.67+key*exposure*(.21+.43*lit))*clamp(.96-shelter+recess,.42,1.29)+key*exposure*.78*gloss;
  let film=mix(base,vec3f(.14,.082,.044),saturate(amount*wet*.23*mass));
  return mix(film,sheet,foam*(.45+.43*smoothstep(.19,.6,tuft)));`:`
  let mat=washSheet(p.xz,region,mass,churn,sun.xz,field,linear);
  let young=max(air.y,trail.w);
  // White cores are patchy even where the roller covers the whole
  // column. Preserve the exposed water between successive folds.
  let cap=patchAt(p.xz,region,field,linear);
  // A lip leans downstream by its lift. Look back to the rising
  // material just behind it to shade the exposed side of the fold.
  let weight=patchWeight((p.xz-region.xy)/32.);
  let back=flow/max(.21,length(flow));
  let lip=patchAt(p.xz-back*(.094+air.x),region,field,linear);
  let grain=(lip.g-lip.r)/sqrt(.17+lip.r);
  let ridge=weight*churn*clamp(.69*(cap.a-lip.a)+.82*grain,-.71,.58);
  let peak=weight*(cap.a+.58*mat.y-.42*mat.z)+.57*ridge;
  let jump=smoothstep(.16,.67,churn)*smoothstep(.067,.44,peak+.14*churn);
  let gap=smoothstep(-.41,-.063,ridge+.62*mat.y-.22*mat.z);
  // In shallow, gently flowing water the long cross-stream sheets
  // separate into islands. Resolve their silhouette before fine relief.
  let shallow=(1.-smoothstep(.49,.72,h))*(1.-smoothstep(.11,.42,churn));
  let density=.65*cap.r+.35*lip.r;
  let island=smoothstep(.18,.44,density)*smoothstep(.119,.34,cap.a+.21*(cap.a-lip.a));
  // At a shallow rock contact multiple stamps accumulate over the
  // same hydraulic jump. Open windows in the saturated layer using
  // relief carried with the water on both sides of the lip.
  let margin=weight*(1.-smoothstep(.22,.68,h));
  let fold=(cap.g-cap.r)/sqrt(.19+cap.r)+.56*grain+.38*(cap.a-lip.a);
  let broken=mix(1.,.16+.84*smoothstep(-.17,.25,fold),margin);
  let layer=mix(mat.x,island,shallow*weight)+.97*jump+.056*churn;
  let cover=saturate(amount*wet*layer)*mix(.29+.71*gap,1.,shallow)*broken;
  let cloud=saturate(amount*wet*(.30*mass+.23*young)*(.64+.63*wave.x));
  let n=normalize(vec3f(-wave.y,1.,-wave.z));
  let v=normalize(eye-p);
  let light=saturate(dot(sun,n)+.8*mat.y+.59*ridge+.23*jump);
  let shade=clamp(.97+(.84*mat.y+.78*ridge-.44*mat.z)*(1.-.61*shallow)+.22*air.x,.22,1.39);
  let pigment=deep/(.4+max(deep.x,max(deep.y,deep.z)));
  let scatter=(.16+pigment)*(.37+.72*exposure);
  let occlusion=.24*mat.z+max(.0,-ridge)*.54;
  let film=mix(base,scatter,cloud)*(1.-occlusion*saturate(amount));
  let gloss=pow(saturate(dot(reflect(-v,n),sun)),126.)*(1.4-.57*mat.w);
  let white=(vec3f(.34,.41,.49)+key*exposure*(.25+.79*light+gloss))*shade;
  return mix(film,white,cover*(.79+.21*max(mat.w,jump)));`}
}`,[patches])
