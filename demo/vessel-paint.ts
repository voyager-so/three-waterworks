import {type Node,type MeshBasicNodeMaterial} from 'three/webgpu'
import {normalWorld,positionGeometry,positionWorld,wgsl,wgslFn} from 'three/tsl'

const grain=wgsl(`
fn chalk(p:vec2f)->f32{
  let i=floor(p);
  let xy=fract(p);
  let f=xy*xy*(3.-2.*xy);
  let a=vec4f(i.x,i.x+1.,i.x,i.x+1.);
  let b=vec4f(i.y,i.y,i.y+1.,i.y+1.);
  let u=fract(a*.1031+b*.11369);
  let h=fract(u*(u+33.33)*(u+17.21));
  return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
}`)

const salt=wgslFn(`fn salt(c:vec3f,q:vec3f,p:vec3f,n:vec3f,wear:f32)->vec3f{
  // Bleached enamel, streaks running down from the rail, salt at
  // the load line. Attach grain to the boat as it pitches and heels.
  let uv=vec2f(q.z+.47*q.x,q.y);
  let flake=chalk(uv*88.);
  let patches=chalk(uv*4.5);
  let runs=chalk(uv*vec2f(38.,5.)+patches*.94);
  let scale=.55*patches+.28*runs+.17*flake;
  let film=1.-smoothstep(.04,.28,p.y+.07*(scale-.5));
  let panel=abs(fract((q.y+.005*patches)*8.)-.5);
  let seams=1.-smoothstep(.005,.048,panel);
  let rust=smoothstep(.52,.86,runs)*smoothstep(.31,.74,patches);
  let face=1.-abs(n.y);
  let luma=dot(c,vec3f(.24,.66,.1));
  let faded=mix(c,vec3f(luma),.2+.25*wear);
  let coat=faded*(.91+.45*(scale-.5)-wear*(.18*seams+.48*rust));
  let stain=vec3f(.046,.026,.014)*rust*face*wear;
  let grime=1.-.48*film-.17*face*(1.-smoothstep(.08,.63,q.y));
  return (coat+stain)*grime+vec3f(.013,.031,.038)*film*flake;
}`,[grain])

export function saltPaint(paint:MeshBasicNodeMaterial,wear:number){
  paint.colorNode=salt(paint.colorNode!,positionGeometry,positionWorld,normalWorld,wear) as Node<'vec3'>
}
