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

export const coastShade=wgslFn(`fn coastShade(p:vec3f,eye:vec3f,s:vec4f,a:vec4f,
  bottom:vec4f,lip:vec2f,bank:f32,t:f32,sun:vec3f,amount:f32,n:vec3f,sky:vec3f,key:vec3f,deep:vec3f,scatter:vec3f,
  travel:f32,extinction:vec3f,scattering:vec3f,absorption:vec3f,rough:f32,fog:f32,froth:texture_2d<f32>,smp:sampler)->vec4f{
  let v=normalize(eye-p);
  let d=length(p-eye);
  let depth=max(0.,s.w);
  let tilt=smoothstep(.24,.85,length(s.yz));
  let uv=p.xz-.55*a.yz+mix(vec2f(-.28,-.73),s.yz/max(.01,length(s.yz)),tilt)*p.y;
  let broken=lip.x*smoothstep(.51,.87,a.w);
  let steep=smoothstep(.10,.43,a.w)*smoothstep(.25,.67,length(s.yz))*smoothstep(.21,.55,depth);
  let mu=saturate(dot(n,v));
  let r=reflect(-v,n);
  let film=1.-smoothstep(.02,.14,depth);
  let fresnel=.023+(.64+.25*film)*pow(1.-mu,5.);
  let glint=pow(saturate(dot(r,sun)),660./(1.+rough*34.))*10./(1.+rough*34.)*smoothstep(.022,.095,depth);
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
    let thread=textureSampleLevel(froth,smp,vec2f(2.74*p.x+.26*p.z+.21*streak.r,1.04*p.y-.83*t),lod);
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
    trails=steep*smoothstep(.59,.86,.61*thread.g+.39*streak.r)*smoothstep(-.18,.57,p.y)*(.25+.54*broken);
  }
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
  let cliff=smoothstep(.27,.72,bank)*(1.-smoothstep(.05,.29,depth));
  let surge=smoothstep(.07,.52,a.w);
  let meniscus=cliff*surge*smoothstep(.35,.65,.62*web.r+.38*grain.g);
  let veil=white+.37*a.w+.18*a.x;
  let feather=smoothstep(.33,.64,p.y+.13*(web.g-.5))*smoothstep(.3,.84,a.w);
  let foam=saturate((veil*(1.-.99*face)*(1.-cliff*(1.-surge))+trails+meniscus+feather*(.05+.43*broken))*amount);
  let distanceInWater=max(.0,bottom.w);
  let hit=p+distanceInWater*refract(-v,n,1./1.333);
  let light=refract(-sun,vec3f(0.,1.,0.),1./1.333);
  let incident=max(0.,p.y-hit.y)/max(.15,-light.y);
  let entry=hit.xz-light.xz*incident;
  let footprint=max(length(dpdx(entry)),length(dpdy(entry)));
  let transmittance=exp(-absorption*distanceInWater);
  var bed=bottom.rgb*transmittance;
  if(incident>0. && column<2.65){
    let scale=.235;
    let pattern=textureSampleLevel(froth,smp,entry*scale+t*vec2f(.046,-.053),log2(max(1.,256.*scale*footprint)));
    // Intersect two independently moving folds. Blur with the projected
    // footprint and fade their contrast as the sun grazes the surface.
    let crossWave=textureSampleLevel(froth,smp,entry.yx*.31+t*vec2f(.033,.057),log2(max(1.,79.*footprint)));
    let caustic=min(abs(pattern.r-.5),abs(crossWave.g-.5));
    let width=.026+min(.06,footprint*.52+.013*incident);
    let focus=.91*(1.-smoothstep(0.,width,caustic))-2.73*width;
    let contrast=smoothstep(.023,.152,incident)*(1.-smoothstep(.56,1.85,incident))*smoothstep(.03,.61,sun.y)
      *(1.-smoothstep(.026,.094,footprint));
    bed*=.62+exp(-absorption*incident)*max(vec3f(0.),.38+key*focus*contrast);
  }
  let shallow=bed+inside*(1.-transmittance);
  let deepMix=max(steep,smoothstep(.64,2.65,column));
  let through=select(inside,mix(shallow,inside,deepMix),bottom.w>=0.);
  let base=mix(through,mix(sky,through,.89*smoothstep(0.,.25,-r.y)),fresnel)+glint*key;
  let pores=.5-grain.b+.58*(grain.a-.28);
  let relief=.69*(web.x-.5)+.57*(grain.r-.5)+.37*pores;
  let exposure=.16+.8*dot(n,sun)+.52*relief;
  let fill=vec3f(.36,.48,.55)*(.52+.48*n.y);
  let bubbles=foamLight(fill,key,inside,foam,1.+relief,exposure,saturate(dot(-v,sun)));
  let alpha=select(saturate(.53*path+fresnel+foam+glint+steep),1.,bottom.w>=0.);
  // The bank gradient distinguishes rock contact from the sloping beach.
  let result=mix(base,bubbles,foam)*(1.-cliff*(.28-.15*foam));
  let haze=fog*(1.-exp(-.0022*d));
  return vec4f(mix(result,vec3f(.65,.84,.98),haze),alpha*smoothstep(.003,.018,depth));
}`,[wgsl(foamLightWGSL)])
