import { Vector3, Vector4, type Node } from 'three/webgpu'
import { cameraPosition, positionWorld, uniform, wgsl, wgslFn } from 'three/tsl'
import type {createBluewater,createInteractionField} from '../src'
import type {createRotorSpray} from '../src/ocean/rotor-spray'
import {hoist} from './helicopter-model'

const spot=wgsl(`
fn spindrift(q:vec2f)->f32{
  let cells=floor(q);
  let u=fract(q);
  let w=u*u*(3.-2.*u);
  let k=fract(dot(cells,vec2f(.1271,.3593))+vec4f(0.,.1271,.3593,.4864));
  let h=fract(71.91*k*(k+24.93));
  return mix(mix(h.x,h.y,w.x),mix(h.z,h.w,w.x),w.y);
}
fn beam(p:vec3f,lamp:vec3f,axis:vec3f)->f32{
  let delta=p-lamp;
  let d=max(.0,dot(delta,axis));
  let w=.23+.37*d;
  let r=length(delta-axis*d)/w;
  return smoothstep(0.,.27,d)*(exp(-4.6*r*r)+.24*(1.-smoothstep(.68,1.,r)))/(1.+.083*d*d);
}`)

const spray=wgslFn(`fn litSpray(p:vec3f,lamp:vec3f,axis:vec3f)->vec3f{
  let spill=beam(p,lamp,axis);
  let scatter=beam(p+vec3f(0.,.57,0.),lamp,axis);
  return vec3f(.48,.55,.58)+vec3f(19.,17.9,13.)*(spill+scatter);
}`,[spot])

// Short wind ripples propagate out of the stationary pressure core.
// Integrate mist only on the portion of each eye ray near the light axis.
const flood=wgslFn(`fn searchlight(sea:vec3f,p:vec3f,eye:vec3f,lamp:vec3f,axis:vec3f,
    wash:vec4f,t:f32,foam:f32)->vec3f{
  let toEye=eye-p;
  let ray=normalize(toEye);
  let q=p.xz-wash.xy;
  let r=length(q);
  let u=q/max(.001,r);
  let a=atan2(u.y,u.x);
  let phase=sin(3.*a+t*2.8)+.47*sin(11.*a-t*3.1)+.16*sin(26.*a+t);
  let gust=sin(7.*q.x-4.*q.y-4.*t)+.59*sin(9.*q.y+3.*q.x+2.*t);
  let s=r+.14*phase+.083*sin(3.*q.x+1.9*q.y-3.*t)+.039*gust;
  let aa=fwidth(s);
  let short=sin(37.*s-24.*t+1.8*phase)*(1.-smoothstep(.025,.098,aa));
  let long=(.51*sin(17.*s-14.2*t+phase)+.31*sin(24.*s-18.*t+6.*a)+.18*sin(11.*s-11.*t-9.*a))*(1.-smoothstep(.07,.18,aa));
  let wall=wash.w*smoothstep(.51,3.7,r)*(1.-smoothstep(wash.z-.9,wash.z+2.,r));
  let n=normalize(cross(dpdy(p),dpdx(p)));
  let up=n*sign(n.y);
  let facet=normalize(mix(up,vec3f(0.,1.,0.),.47*wall)+
    vec3f(u.x,0.,u.y)*wall*(.069*long+.052*short));
  // In the wall jet, foam rides exposed wave faces. Stretch the
  // breakup along the outgoing characteristics and shear it in azimuth.
  let age=(r-wash.z)*.16;
  let launch=t-age;
  let streak=a-.19*age-.043*sin(a*5.+launch*1.7);
  let pulse=.48*sin(3.*streak-1.86*launch)+.33*cos(7.*streak+1.1*launch)+.19*sin(11.*streak+.73*launch);
  let front=r-wash.z-1.38*pulse+1.74*p.y;
  let exposure=smoothstep(-.37,.57,pulse+1.8*p.y-1.62*dot(u,up.xz));
  let ribbon=vec2f(streak*67.,r*1.63-6.4*t);
  let clumps=spindrift(ribbon*vec2f(.19,.47));
  let filaments=spindrift(ribbon+clumps*1.37)+.53*spindrift(ribbon*1.89)-.81;
  let foamLine=exp(-front*front*.24)*smoothstep(.13,.62,filaments+.16*long+.23*(clumps-.5));
  let drift=.68*wash.w*exposure*foamLine*foam*(1.-smoothstep(.014,.058,fwidth(streak)));
  let dir=normalize(lamp-p);
  let spec=pow(saturate(dot(reflect(-ray,facet),dir)),71.);
  let rim=pow(1.-saturate(dot(ray,facet)),4.);
  let rippled=sea*(.68+.12*short+.14*long)+rim*vec3f(.29,.43,.59);
  let source=vec3f(1.,.89,.69);
  let pool=beam(p,lamp,axis)*source*(1.7+3.2*sea+21.*spec);
  let ortho=ray-axis*dot(ray,axis);
  let along=dot(lamp-p,ortho)/max(.001,dot(ortho,ortho));
  let hit=p+ray*clamp(along,0.,length(toEye))-lamp;
  var fog=0.;
  if(length(hit-axis*dot(hit,axis))<5.){
    let span=min(13.,4.7/max(.1,length(ortho)));
    let lower=max(0.,along-span);
    let stepSize=max(0.,min(length(toEye),along+span)-lower)/16.;
    for(var i=0;i<16;i++){
      let samplePoint=p+ray*(lower+(f32(i)+.5)*stepSize);
      fog+=stepSize*beam(samplePoint,lamp,axis);
    }
  }
  // The near-field cone can be narrower than one integration step.
  let src=lamp-eye;
  let miss=length(src-ray*dot(src,ray));
  let halo=select(0.,.083/(.05+miss*miss),dot(src,ray)<0.&&length(src)<length(toEye));
  return mix(mix(sea,rippled,wall),vec3f(.47,.58,.61)+source*beam(p,lamp,axis)*6.,saturate(drift))+pool+source*(fog*.31+halo);
}`,[spot])

export function searchlight(sea:ReturnType<typeof createBluewater>,veil:ReturnType<typeof createRotorSpray>){
  const lamp=uniform(new Vector3()),axis=uniform(new Vector3()),wash=uniform(new Vector4()),t=uniform(0)
  // The interaction field starts at rest. Give the analytic airborne
  // layer one hub-to-surface transit before reaching full opacity.
  const foam=uniform(1),spinUp=t.smoothstep(0,.46)
  const args={lamp,axis,p:positionWorld}
  const water=sea.mesh.material
  water.colorNode=flood({...args,eye:cameraPosition,sea:water.colorNode!,wash,t,foam}) as Node<'vec3'>
  for(const mesh of veil.objects){
    const material=mesh.material
    const jet=mesh.name==='Rotor spray'
    material.opacityNode=(material.opacityNode as Node<'float'>).mul(jet?1.61:mesh.name==='Rotor mist'?.084:.21).mul(spinUp)
    material.colorNode=(material.colorNode as Node<'vec3'>).mul(spray(args) as Node<'vec3'>)
  }
  const up=new Vector3(0,1,0)
  return {
    foam,
    update(time:number,hub:Vector3,heading:number,field:ReturnType<typeof createInteractionField>){
      t.value=time
      lamp.value.set(0,-3.19,2.954).applyAxisAngle(up,heading).add(hub)
      axis.value.copy(hoist).setY(-hub.y).applyAxisAngle(up,heading).add(hub)
      axis.value.x+=.71*Math.sin(.81*time)
      axis.value.z+=.69*Math.cos(.91*time)
      axis.value.sub(lamp.value).normalize()
      const f=field.downwash
      wash.value.set(f?.x??0,f?.z??0,f?.radius??6.7,f?Math.min(1,time/.46,f.airSpeed/20):0)
    },
  }
}
