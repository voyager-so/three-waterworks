import {focusWGSL} from '../detail/caustics.js'
import type {createRipples} from '../detail/ripples.js'
import {swashWGSL} from './swash.js'
import {foamStructureWGSL} from '../detail/foam-structure.js'
import {foamLightWGSL} from '../spectral/froth.js'
import {wgsl,wgslFn} from 'three/tsl'

export const coastNormal=wgslFn(`fn coastNormal(p:vec3f,s:vec4f,t:f32,
  froth:texture_2d<f32>,smp:sampler)->vec3f{
  let depth=max(0.,s.w);
  let chop=textureSample(froth,smp,p.xz*.105-vec2f(.011,.076)*t);
  let fine=textureSample(froth,smp,p.zx*.47-vec2f(.127,.084)*t+.09*chop.xy);
  let ripple=((chop.xy-.5)*.21+(fine.xy-.5)*.144)*smoothstep(.004,.14,depth);
  let cap=textureSample(froth,smp,p.xz*1.2+chop.xy*.109-vec2f(.16,.22)*t).rg-.5;
  let slope=s.yz+ripple+cap*.072*smoothstep(.01,.09,depth);
  return normalize(vec3f(-slope.x,1.,-slope.y));
}`)

export const shortTile=2.46,longTile=4.79
type Ripples=Pick<ReturnType<typeof createRipples>,'tile'|'slope'>

// Each lattice stores normal slopes and their second moment. Low pass
// the resolved slopes with the pixel footprint, adding the missing
// energy to specular roughness instead of aliasing distant highlights.
export const capillary=(a:Ripples,b?:Ripples)=>wgslFn(`fn capillary(
    p:vec3f,s:vec4f,slip:vec2f,small:texture_2d<f32>,sa:sampler,large:texture_2d<f32>,sb:sampler)->vec4f{
  let q=p.xz+slip;
  let turn=mat2x2f(.8,.6,-.6,.8);
  let first=textureSample(small,sa,q/${a.tile}+${.5/a.slope.width});
  let other=${b?`textureSample(large,sb,turn*q/${b.tile}+${.5/b.slope.width})`:'vec4f(0.)'};
  let variance=max(0.,first.w-dot(first.xy,first.xy))+max(0.,other.w-dot(other.xy,other.xy));
  let shallow=smoothstep(.003,.071,s.w);
  let amplitude=shallow*(.91+.14*smoothstep(.12,.78,s.w)+1.4*length(slip));
  let slope=-s.yz+amplitude*(first.xy+transpose(turn)*other.xy);
  return vec4f(normalize(vec3f(slope.x,1.,slope.y)),variance*amplitude*amplitude);
}`)

// Specific scattering 3Q/(2 rho D), Q = 2 for large grains. One
// mg/L is 0.001 kg/m³. Use quartz density and 200 micron fine sand.
export const sandExtinction=(mgPerL:number)=>.003*mgPerL/(2650*.0002)

export const coastShade=(detail:boolean,barrel=false)=>wgslFn(`fn coastShade(p:vec3f,eye:vec3f,s:vec4f,a:vec4f,
  ${detail?'near:texture_2d<f32>,far:texture_2d<f32>,lightSampler:sampler,slip:vec2f,cycle:f32,contactDepth:f32,sunlight:f32,second:vec2f,blend:f32,cells:texture_2d<f32>,linear:sampler,lace:texture_2d<f32>,filterLace:sampler,':''}
  bottom:vec4f,lip:vec2f,bank:f32,t:f32,sun:vec3f,amount:f32,n:vec3f,sky:vec3f,key:vec3f,deep:vec3f,scatter:vec3f,
  travel:f32,extinction:vec3f,scattering:vec3f,absorption:vec3f,rough:f32,fog:f32,froth:texture_2d<f32>,smp:sampler)->vec4f{
  let v=normalize(eye-p);
  let d=length(p-eye);
  let depth=max(0.,${detail?'contactDepth':'s.w'});
  let broken=lip.x*smoothstep(.51,.87,a.w);
  let steep=smoothstep(.10,.43,a.w)*smoothstep(.25,.67,length(s.yz))*smoothstep(.21,.55,depth);
  let mu=saturate(dot(n,v));
  let r=reflect(-v,n);
  // Averaging the view cosine towards the mean surface keeps the
  // horizon bright even when only a thin film covers the bed.
  let facing=saturate(mix(mu,max(.0,v.y),.32));
  let fresnel=(.021+.82*pow(1.-facing,5.)/(1.+rough*14.))${barrel?'*(.085+.915*max(1.-smoothstep(.03,.2,facing),smoothstep(.024,.118,depth)))':detail?'*(.24+.76*smoothstep(.0,.042,depth))':''};
  // GGX tail with a finite sun and unresolved slope variance.
  let halfRay=(sun+v)*inverseSqrt(max(.00001,dot(sun+v,sun+v)));
  // Split close highlights across fine travelling facets. The mip
  // chain averages them back into the broader lobe at grazing angles.
  let micro=textureSample(froth,smp,p.xz*4.7-t*vec2f(.28,.73)).rg-.5;
  let tiltSun=micro*.136*smoothstep(.01,.13,depth)*(1.-smoothstep(2.,6.,d));
  let nh=saturate(dot(normalize(n+vec3f(tiltSun.x,0.,tiltSun.y)),halfRay));
  let spread=.00019+.18*rough;
  let denom=1.-nh*nh*(1.-spread);
  let peak=.0031*spread/(denom*denom);
  let glint=peak/(1.+.42*peak)*smoothstep(.006,.085,depth)*saturate(dot(n,sun)*2.);
  // Overhead, colour follows the bottom. Passing crests must not turn
  // a constant-depth offshore strip into alternating shoals and holes.
  let overhead=smoothstep(.28,.86,v.y);
  let column=mix(depth,max(0.,depth-p.y),overhead*smoothstep(.72,1.93,depth));
  let path=column/mix(max(.47,mu),1.,overhead);
  let water=mix(scatter,deep,smoothstep(.08,3.15,path));
  let crest=smoothstep(.08,.72,p.y)*smoothstep(.04,.6,depth);
  let body=water*(.57+.62*key*saturate(dot(n,sun)))+scatter*(.34-.31*overhead)*crest*key;
  var inside=body;
  var face=0.;
  var trails=0.;
  if(steep>0.){
    let lod=log2(max(1.,d*.71));
    // Draw narrow threads up the face, independent of the stretched swash UV.
    let streak=textureSampleLevel(froth,smp,vec2f(.52*p.x+.05*p.z+.04*t,.28*p.y-.26*t-.042*p.z),lod);
    let thread=textureSampleLevel(froth,smp,vec2f(4.13*p.x+.11*p.z+.08*streak.r,.51*p.y-.4*t),lod);
    face=steep*(1.-smoothstep(.41-.57*broken,.76-.46*broken,p.y+.25*(streak.g-.5)));
    let ribs=.65*(streak.g-.5)+.47*(thread.r-.5);
    let back=saturate(dot(-v,sun));
    let beam=exp(-extinction*travel);
    let crown=smoothstep(-.38,.88,p.y+.19*lip.y+.21*(streak.r-.5));
    let fill=deep*.84+scatter*.09;
    let light=scattering*(.16+key*(.37+.68*back*back)*beam)
      +.13*key*beam*beam*(.34+.66*back)*crown;
    let glass=mix(fill,light,crown)*max(.12,1.+.52*ribs+.17*lip.y)*(1.-.53*broken);
    inside=mix(body,glass,steep);
    trails=steep*smoothstep(.66,.88,.71*thread.g+.29*streak.r)*smoothstep(-.18,.57,p.y)*(.14+.36*broken);
  }
  let distanceInWater=max(.0,bottom.w);
  // A receiver sees a cone through the short waves. Use its mean
  // direction for light lookup so caustics don't swim with every facet.
  let receiver=normalize(mix(n,vec3f(-s.y,1.,-s.z),.48));
  let hit=p+distanceInWater*refract(-v,receiver,1./1.333);
  let light=refract(-sun,normalize(vec3f(-s.y,1.,-s.z)),1./1.333);
  let incident=max(0.,p.y-hit.y)/max(.15,-light.y);
  let entry=hit.xz-light.xz*incident;
  ${detail?`
  // Project up the wall of a breaker and across the moving foam sheet.
  let upright=smoothstep(.18,.57,length(s.yz))*smoothstep(.06,.34,a.w);
  let rim=(1.-smoothstep(.005,.019,depth))*smoothstep(.008,.093,a.x);
  let retreat=1.-smoothstep(.032,.23,depth);
  let power=a.x*(1.-.32*retreat*(1.-a.w));
  let sheet=washSheet(p.xz,a.yz,second,blend,power,a.w,rim,cycle,sun.xz,froth,smp,lace,filterLace);
  let front=vec2f(p.x+.31*p.z,p.y-.62*p.z)+vec2f(.036,-.38)*t;
  let vertical=coastLace(front,a.x*upright,a.w*upright,depth,vec2f(0.),sun.xz,froth,smp,cells,linear);
  let mat=mix(sheet,vertical,upright);
  let white=mat.x*(1.-.39*smoothstep(10.,32.,d))*(1.-.45*smoothstep(.7,1.8,depth));
  let relief=mat.y;
  let fleck=mat.w+.5;
  let line=rim*(.98+.16*fleck);
  let veil=max(white*1.39,line*1.44)+.05*a.w;
  let shadow=saturate(mat.z*amount)*sunlight;`:`
  let tilt=smoothstep(.24,.85,length(s.yz));
  let uv=p.xz-.55*a.yz+mix(vec2f(-.28,-.73),s.yz/max(.01,length(s.yz)),tilt)*p.y;
  let eddy=textureSample(froth,smp,uv*.137+vec2f(.004,-.013)*t);
  let web=textureSample(froth,smp,uv*.39+eddy.rg*.125);
  let grain=textureSample(froth,smp,uv*1.53+web.rg*.08);
  let lace=abs(eddy.x*.66+web.x*.34-.5);
  let sheet=1.-smoothstep(.012,.14,depth);
  let coverage=a.x*(.78+.38*sheet)+.46*a.w;
  let holes=lace*2.42+.43*web.y+.35*eddy.y+.22*grain.r+.17*grain.b;
  let network=1.-smoothstep(.004,.039,lace+.04*(grain.y-.5));
  let stranded=network*smoothstep(.12,.65,a.x)*(.48+.45*sheet);
  let white=max(stranded,smoothstep(.08,.36,coverage-holes+.12)*smoothstep(.0,.15,a.x+a.w));
  let pores=.5-grain.b+.58*(grain.a-.28);
  let relief=.69*(web.x-.5)+.57*(grain.r-.5)+.37*pores;
  let fleck=.62*web.r+.38*grain.g;
  let veil=white+.37*a.w+.18*a.x;
  let sunlight=1.;`}
  let cliff=smoothstep(.27,.72,bank)*(1.-smoothstep(.05,.29,depth));
  let surge=smoothstep(.07,.52,a.w);
  let meniscus=cliff*surge*smoothstep(.35,.65,fleck);
  let feather=smoothstep(.33,.64,p.y+.13*(fleck-.5))*smoothstep(.3,.84,a.w);
  ${barrel?`
  // Return entrained air to the rock contact even when the local
  // roller has passed. Leave clear gaps between the runoff streaks.
  let bankAir=smoothstep(.31,1.12,bank)*(1.-smoothstep(.17,.61,depth))*smoothstep(.018,.33,a.x);
  let wash=bankAir*(.19+.86*white)*smoothstep(.18,.59,fleck+.36*relief);`:'let wash=0.;'}
  let foam=saturate((wash+veil*(1.-.99*face)*(1.-cliff*(1.-surge))+trails+meniscus+feather*(.05+.43*broken))*amount);
  let footprint=max(length(dpdx(entry)),length(dpdy(entry)));
  let transmittance=exp(-absorption*distanceInWater);
  var bed=bottom.rgb*transmittance;
  ${detail?`
  if(incident>0. && column<2.65){
    let h=max(.0,p.y-hit.y);
    let contrast=smoothstep(.012,.13,h)*(1.-smoothstep(.67,1.51,h))*smoothstep(.03,.61,sun.y)
      *(1.-shadow)*(1.-foam)*(1.-.85*a.x)*sunlight*exp(-3.*travel);
    var lightGain=0.;
    if(contrast>0.){
      let q=entry+slip;
      let turn=mat2x2f(.8,.6,-.6,.8);
      let blur=.32*(1.-smoothstep(.035,.18,h))+1.3*smoothstep(.46,1.22,h);
      let lod=log2(max(1.,footprint*f32(textureDimensions(near).x)/${shortTile}))+blur;
      let otherLod=log2(max(1.,footprint*f32(textureDimensions(far).x)/${longTile}))+blur;
      let small=textureSampleLevel(near,lightSampler,q/${shortTile},lod);
      let large=textureSampleLevel(far,lightSampler,turn*q/${longTile},otherLod);
      let focus=mix(focusAt(small,h),focusAt(large,h),.55+.36*smoothstep(.18,.72,h));
      let gain=focus-1.;
      lightGain=clamp(1.62*gain,-.41,1.47);
    }
    let direct=exp(-absorption*incident);
    bed*=direct*max(vec3f(0.),1.+key*contrast*lightGain)*(1.-.56*shadow);
  }`:''}
  let shallow=bed+inside*(1.-transmittance);
  let deepMix=max(steep,smoothstep(.64,2.65,column));
  let through=select(inside,mix(shallow,inside,deepMix),bottom.w>=0.);
  // Entrained air interrupts the mirror surface and shadows the
  // trough. Preserve the clean sky reflection between breaking fronts.
  let churn=smoothstep(.17,.89,a.x+.61*a.w);
  let reflected=mix(sky,through,.69*smoothstep(0.,.32,-r.y));
  let hollow=churn*smoothstep(.07,.43,depth)*(1.-smoothstep(.14,.84,p.y));
  let base=mix(mix(through,body,.55*hollow),reflected,fresnel*(1.-.81*churn))+glint*key*sunlight*(1.-churn);
  ${detail?`
  // Resolve only a fraction of the solar disc in cavities. Multiple
  // scattering fills the occluded side with cooler light from above.
  let incidence=saturate(dot(n,sun)+.78*relief-.18*hollow);
  let day=smoothstep(.01,.61,sun.y);
  let diffuse=mix(vec3f(.15,.16,.21),vec3f(.27,.37,.43),day)*(.67+.33*n.y);
  let soft=diffuse*clamp(1.+relief,.46,1.14);
  let beam=key*sunlight*(.061+.74*incidence+.12*pow(saturate(dot(-v,sun)),2.));
  let thickness=smoothstep(.07,.83,foam+.48*relief);
  let bubbles=mix(base,soft+beam*clamp(.94+relief,.29,1.41),.48+.52*thickness);`:`
  let exposure=.16+.8*dot(n,sun)+.52*relief-.27*hollow;
  // Broadband relief darkens recessed foam even under a bright sky.
  let fill=vec3f(.28,.401,.462)*(.52+.48*n.y)*clamp(1.+relief,.48,1.);
  let bubbles=foamLight(fill,key*sunlight,inside,saturate(1.29*foam),1.+.93*relief,exposure,saturate(dot(-v,sun)));`}
  let alpha=select(saturate(.53*path+fresnel+foam+glint+steep),1.,bottom.w>=0.);
  // The bank gradient distinguishes rock contact from the sloping beach.
  let result=mix(base,bubbles,foam)*(1.-cliff*(.28-.15*foam));
  let haze=fog*(1.-exp(-.0022*d));
  let width=${detail?'.004+min(.012,fwidth(depth))':'.013+min(.035,fwidth(depth))'};
  return vec4f(mix(result,vec3f(.65,.84,.98),haze),alpha*smoothstep(.002,width,depth));
}`,[wgsl(foamLightWGSL+(detail?foamStructureWGSL+swashWGSL+focusWGSL:''))])
