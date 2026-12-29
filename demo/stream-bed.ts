import type {MeshBasicNodeMaterial,Node} from 'three/webgpu'
import {positionWorld,texture,uniform,wgslFn} from 'three/tsl'
import {loadPebbles} from './materials/bay-maps'

// Gravel in the submerged part of the existing terrain. Keep the hydraulic
// mesh and the camera floor intact. In particular, never raise the gravel
// across the wet/dry contour of a boulder.
const gravel=wgslFn(`fn wetGravel(p:vec3f,base:vec3f,level:f32,grade:f32,t:f32,
    pigment:texture_2d<f32>,smp:sampler,normalMap:texture_2d<f32>)->vec3f{
  let h=level-grade*p.z-p.y;
  let q=p.xz+vec2f(.29,.64)*p.y;
  let dx=dpdx(q);
  let dy=dpdy(q);
  let n=cross(dpdx(p),dpdy(p));
  let flat=abs(n.y)*inverseSqrt(max(dot(n,n),1.e-18));
  let weight=smoothstep(.02,.24,h)*smoothstep(.47,.92,flat);
  if(weight<=0.){return base;}
  let st=q*.38;
  let alt=vec2f(-q.y,q.x)*.74;
  let a=textureSampleGrad(pigment,smp,st,.38*dx,.38*dy).rgb;
  let b=textureSampleGrad(pigment,smp,alt,.74*dx.yx*vec2f(-1,1),.74*dy.yx*vec2f(-1,1)).rgb;
  let r=textureSampleGrad(normalMap,smp,st,.38*dx,.38*dy).xy-.5;
  let beds=smoothstep(-1.1,1.1,sin(q.x*1.8+.81*q.y)+sin(q.y*2.2+q.x*.7)+1.2*b.g);
  let sun=saturate(.64-1.58*r.x+.94*r.y);
  let stain=.61+.22*sin(q.x*.94-q.y)+.17*sin(q.y*2.46+q.x*.41);
  let gravel=mix(b,a,beds)*vec3f(1.17,1.03,.87)*(.46+.86*sun);
  let caustic=sin(q.x*9.2-q.y*5.1+3.1*t+sin(q.y*7.8-t*1.8))
    +sin(q.y*11.6+q.x*6.4-3.4*t+sin(q.x*4.3+2.8*t));
  let light=1.+1.48*exp(-9.*caustic*caustic)*exp(-1.17*h)*(1.-smoothstep(.02,.09,length(dx)+length(dy)));
  let shelter=clamp(dot(base,vec3f(.9,2.6,.7)),.13,.79);
  let rock=gravel*(.34+.49*stain)*(.47+shelter)*light;
  return mix(base,rock,weight);
}`)

export function streamBed(material:MeshBasicNodeMaterial,level:number,grade=0){
  const t=uniform(0)
  const loader=loadPebbles(([color,normals])=>{
    const pigment=texture(color)
    material.colorNode=gravel({p:positionWorld,base:material.colorNode!,level,grade,t,
      pigment,smp:pigment,normalMap:texture(normals)}) as Node<'vec3'>
    material.needsUpdate=true
  })
  return {...loader,update(time:number){t.value=time}}
}
