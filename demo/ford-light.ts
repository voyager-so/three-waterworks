import {Vector2,Vector4,type Node} from 'three/webgpu'
import {uniform,wgslFn} from 'three/tsl'

const visibility=wgslFn(`fn fordShadow(p:vec3f,c:vec4f,r:vec2f)->f32{
  let a=cos(r.y);
  let b=sin(r.y);
  let local=mat2x2f(a,b,-b,a);
  let sun=normalize(vec3f(-.52,.56,-.65));
  let d=local*sun.xz;
  let light=vec3f(d.x,sun.y,d.y);
  let rel=local*(p.xz-vec2f(c.x,r.x));
  let q=vec3f(rel.x,p.y-c.y,rel.y);
  let rise=q.x*c.z-q.z*c.w;
  let h=(q.y-rise);
  let rate=max(.25,light.y-light.x*c.z+light.z*c.w);
  let roof=q.xz+vec2f(-.34,0.)+light.xz*max(0.,(1.91-h)/rate);
  let frame=q.xz+light.xz*max(0.,(.94-h)/rate);
  let d0=abs(roof)-vec2f(1.47,.91);
  let d1=abs(frame)-vec2f(2.09,.98);
  let shade=min(max(d0.x,d0.y),max(d1.x,d1.y));
  let w=.045+.069*max(0.,1.5-h);
  let wheels=abs(abs(q.xz)-vec2f(1.3,.8))-vec2f(.41,.19);
  let contact=smoothstep(-.04,.18,max(wheels.x,wheels.y));
  return mix(min(contact,smoothstep(-w,w,shade)),1.,smoothstep(1.83,2.1,h));
}`)

export function createTruckShadow(sample:(p:Node<'vec3'>)=>Node<'float'>){
  const body=uniform(new Vector4()),road=uniform(new Vector2())
  return {
    sunAt:(p:Node<'vec3'>)=>sample(p).mul(visibility({p,c:body,r:road}) as Node<'float'>),
    update(pose:{x:number;y:number;z:number;heading:number;pitch:number;roll:number}){
      road.value.set(pose.z,pose.heading-Math.PI/2)
      body.value.set(pose.x,pose.y,-Math.tan(pose.pitch),Math.tan(pose.roll))
    },
  }
}
