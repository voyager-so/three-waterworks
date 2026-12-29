import {type Node,type MeshBasicNodeMaterial} from 'three/webgpu'
import {normalWorld,positionGeometry,positionWorld,wgsl,wgslFn} from 'three/tsl'

export const grain=wgsl(`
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

// The dry scuffs belong to the enamel. The bright return travels with
// the waves. Trace a reflected ray to the water, then use a family of
// short gravity waves to focus the return into moving, broken ribbons.
export const gelcoat=wgsl(`
fn topsides(c:vec3f,q:vec3f,p:vec3f,n:vec3f,v:vec3f,t:f32,
    level:f32,h:f32,sky:vec3f,sea:vec3f)->vec3f{
  let uv=vec2f(q.z+.53*q.x,q.y);
  let aa=length(fwidth(uv));
  let grain=chalk(uv*137.);
  let runs=chalk(uv*vec2f(21.,2.7));
  let peel=(grain-.5)*(1.-smoothstep(.003,.018,aa));
  let filth=.04*(runs-.5)+.016*peel;
  let line=level/h+filth;
  let wet=1.-smoothstep(.14,.56,line);
  let r=reflect(-v,n);
  let facing=saturate(dot(n,v));
  let grazing=pow(1.-facing,5.);
  let reach=clamp(level/max(.096,-r.y),0.,3.);
  let u=p.xz+r.xz*reach;
  let phase=vec3f(dot(u,vec2f(7.4,3.1))-8.9*t,dot(u,vec2f(-6.1,12.8))-11.8*t,
      dot(u,vec2f(21.,6.))-14.65*t);
  let slopes=sin(phase);
  let focus=dot(slopes,vec3f(.51,.34,.15));
  let band=abs(focus+.24*sin(8.*level+phase.y));
  let filterWidth=min(.6,fwidth(focus));
  let caustic=.063/(.063+band+filterWidth);
  let y=r.y+.018*peel+.105*focus;
  let ripple=mix(sea,sky,.095+.32*caustic);
  let reflected=mix(ripple,sky,smoothstep(-.135,.085,y));
  let brine=smoothstep(.51,.77,grain+runs*.17)*exp(-abs(q.y/h-.32+filth)*18.);
  let drag=chalk(uv*vec2f(3.,174.));
  let scuff=smoothstep(.66,.93,drag)*smoothstep(.48,.82,runs)*(1.-smoothstep(.005,.016,aa));
  let base=c*(.96-.22*wet+.095*runs+.045*peel)+sky*(.026*brine+.034*scuff);
  let bounce=exp(-1.56*max(.0,line))*(.16+1.81*caustic)*(.74+.26*slopes.y);
  let flare=sky*(.012+.36*caustic)*exp(-abs(y)*8.);
  // Folds form where neighbouring reflected rays converge. Compress
  // their vertical spacing on the flared sides and soften subpixel folds.
  let bands=phase+vec3f(18.,-14.,31.)*level+1.4*slopes.zxy;
  let wave=sin(bands)*vec3f(1.22,.94,.68);
  let det=(1.+wave.x+.46*wave.z)*(1.+wave.y+.54*wave.z)-.248*wave.z*wave.z;
  let footprint=min(1.,fwidth(det));
  let glimmer=.096/(.096+abs(det)+.46*footprint);
  let returnLight=(.013+.23*glimmer)*sky*exp(-2.48*max(.0,line));
  return base+returnLight+(.057+.25*wet+.43*grazing)*reflected+flare
    +bounce*(.22*sea+.51*sky*base);
}`,[grain])

const salt=wgslFn(`fn salt(c:vec3f,q:vec3f,p:vec3f,n:vec3f,wear:f32,dynamic:f32)->vec3f{
  // Bleached enamel, streaks running down from the rail, salt at
  // the load line. Attach grain to the boat as it pitches and heels.
  let uv=vec2f(q.z+.47*q.x,q.y);
  let flake=chalk(uv*88.);
  let patches=chalk(uv*4.5);
  let runs=chalk(uv*vec2f(38.,5.)+patches*.94);
  let scale=.55*patches+.28*runs+.17*flake;
  let film=(1.-dynamic)*(1.-smoothstep(.04,.28,p.y+.07*(scale-.5)));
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

export function saltPaint(paint:MeshBasicNodeMaterial,wear:number,dynamic=false){
  paint.colorNode=salt(paint.colorNode!,positionGeometry,positionWorld,normalWorld,wear,Number(dynamic)) as Node<'vec3'>
}
