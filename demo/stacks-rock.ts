import {coveSun} from './tidal-bed'
import { DoubleSide, MeshBasicNodeMaterial, type Node } from 'three/webgpu'
import { attribute, cameraPosition, positionWorld, wgsl, wgslFn } from 'three/tsl'

const weathering=wgsl(`
fn stackNoise(p:vec2f)->f32{
  let i=floor(p);
  let u=fract(p);
  let f=u*u*(3.-2.*u);
  let a=fract(dot(i,vec2f(.1031,.11369))+vec4f(0.,.1031,.11369,.21679));
  let h=fract(73.88*a*(a+31.54));
  return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
}
`)

const face=wgslFn(`fn basaltFace(p:vec3f,eye:vec3f,dye:vec3f)->vec3f{
  let normal=cross(dpdx(p),dpdy(p));
  let view=normalize(eye-p);
  let n=normal*inverseSqrt(max(1e-24,dot(normal,normal)))*sign(dot(normal,view));
  let sun=normalize(vec3f(${coveSun.join(',')}));
  let key=vec3f(1.,.65,.27);
  let horizon=vec3f(1.33,.835,.48);
  let footprint=length(fwidth(p));
  let uv=p.xy+p.z*vec2f(.612,.36);
  let basal=stackNoise(p.xz*1.2+p.y*vec2f(.37,.65));
  let vein=stackNoise(uv*vec2f(4.25,1.13)+.57*basal);
  let fault=stackNoise(vec2f(.96*uv.x,6.*p.y+.82*p.x-.29*p.z)+.74*vein);
  let grain=stackNoise(uv*24.+basal);
  let fine=mix(stackNoise((p.xy+.38*p.z)*63.+2.*grain),.5,smoothstep(.007,.046,footprint));
  let stone=.58*basal+.34*vein+.38*grain+.52*fine;
  let split=smoothstep(.69,.91,fault+.07*grain);
  let relief=mix(.22+stone-.38*split,1.,smoothstep(.03,.21,footprint));
  let salt=smoothstep(.63,.84,.56*vein+.29*grain+.15*fine);
  let lichen=smoothstep(.56,.78,.54*basal+.33*grain+.13*fine+.13*n.y)*smoothstep(1.4,4.,p.y);
  let wet=1.-smoothstep(.29,1.03,p.y+.41*(basal-.5)+.15*grain);
  let algae=smoothstep(.48,.8,.55*grain+.45*vein)*wet;
  var rock=mix(dye,vec3f(.27,.174,.056),lichen*.82);
  rock=mix(rock,vec3f(.023,.068,.065),algae);
  rock=rock*relief*(1.-.46*wet)+salt*vec3f(.037,.034,.031);
  // Darken the undersides and sample blocked light along the ray to the
  // nominal arch plane. The low copper rim picks out sun-facing fractures.
  let at=p+sun*((-4.-p.z)/sun.z);
  let radius=(at.x+.5)/5.55;
  let arch=1.34+3.61*pow(max(0.,1.-radius*radius),.78);
  let blocked=smoothstep(-3.83,-3.05,p.z)*(1.-smoothstep(5.89,6.9,abs(at.x+.5)))
    *smoothstep(arch-.34,arch+.27,at.y)*(1.-smoothstep(5.94,6.52,at.y));
  let direct=saturate(dot(n,sun))*(1.-blocked);
  let up=saturate(.57+.43*n.y);
  let shade=.56+.44*smoothstep(.03,2.43,p.y);
  let ambient=vec3f(.22,.33,.47)*up+vec3f(.093,.067,.057);
  let bounce=vec3f(.039,.26,.23)*(1.-up)*exp(-.28*abs(p.y));
  let reflectY=reflect(-view,n).y;
  let fresnel=.08+.69*pow(1.-saturate(dot(view,n)),4.);
  let sheen=mix(vec3f(.038,.082,.078),horizon*.5,smoothstep(-.21,.24,reflectY));
  let glint=pow(saturate(dot(reflect(-view,n),sun)),68.)*2.*key*(1.-blocked);
  let color=shade*rock*(ambient+bounce+direct*key*2.47)+(sheen*fresnel+glint)*wet*.72;
  let distanceM=length(eye-p);
  let haze=1.-exp(-max(0.,distanceM-14.)*.0098);
  let aureole=pow(saturate(dot(-view,sun)),6.);
  let air=mix(vec3f(.5,.435,.44),horizon,.42*aureole);
  return mix(color,air,haze);
}`,[weathering])

export function basaltMaterial(){
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  material.colorNode=face({p:positionWorld,eye:cameraPosition,dye:attribute('color','vec3')}) as Node<'vec3'>
  return material
}
