import type { Color, Node, Vector3 } from 'three/webgpu'
import { cameraPosition, positionWorld, uniform, wgslFn } from 'three/tsl'

/** Point source for the water's specular lobe. Position and linear
 * intensity are live references. The water does not own either object. */
export interface WaterLamp { position:Vector3; intensity:Color }

const glint=wgslFn(`fn lampGlint(
  p:vec3f,view:vec3f,n:vec3f,lamp:vec3f,intensity:vec3f,rough:f32
)->vec3f{
  let delta=lamp-p;
  let d2=max(.04,dot(delta,delta));
  let l=delta*inverseSqrt(d2);
  let v=normalize(view);
  let sum=l+v;
  let h=sum*inverseSqrt(max(.0001,dot(sum,sum)));
  let nh=saturate(dot(n,h));
  let nl=saturate(dot(n,l));
  let nv=saturate(dot(n,v));
  let vh=saturate(dot(v,h));
  let a2=rough*rough;
  let denom=nh*nh*(a2-1.)+1.;
  let D=a2/(3.141593*denom*denom);
  let G=.5/max(.0001,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
  let F=.0204+.9796*pow(1.-vh,5.);
  let falloff=(1.-smoothstep(225.,900.,d2))/(.24+d2);
  return intensity*min(2.,D*G*nl*F*falloff)*smoothstep(.0,.2,delta.y);
}`)

export function lampReflections(lamps:readonly WaterLamp[],state:Node<'vec4'>,time:Node<'float'>){
  if(lamps.length>8)throw RangeError('Expected at most eight water lamps')
  // A narrow directional glint broadens as it travels across unresolved
  // ripples. Filter the two bands before they get smaller than one pixel.
  const ripple=wgslFn(`fn lampNormal(p:vec3f,s:vec4f,t:f32)->vec4f{
    let width=max(length(dpdx(p)),length(dpdy(p)));
    let q=p.xz;
    let a=vec2f(sin(dot(q,vec2f(7.2,11.3))-8.4*t),cos(dot(q,vec2f(-8.1,14.7))-7.1*t));
    let b=vec2f(sin(dot(q,vec2f(-18.,32.))-13.2*t+a.x),cos(dot(q,vec2f(11.,23.))-11.7*t+a.y));
    let low=1.-smoothstep(.046,.21,width);
    let high=1.-smoothstep(.016,.088,width);
    let slope=s.yz+a*low*.029+b*high*.038;
    return vec4f(normalize(vec3f(-slope.x,1.,-slope.y)),.056+.047*(1.-high)+.054*(1.-low));
  }`)
  const packed=ripple(positionWorld,state,time) as Node<'vec4'>
  const view=cameraPosition.sub(positionWorld)
  const contributions=lamps.map(({position,intensity})=>
    glint(positionWorld,view,packed.xyz,uniform(position),uniform(intensity),packed.w) as Node<'vec3'>)
  return contributions.reduce((a,b)=>a.add(b)).mul(state.w.clamp(0,1).oneMinus())
}
