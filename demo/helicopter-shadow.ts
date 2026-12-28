import { Vector3, Vector4, type Node } from 'three/webgpu'
import { uniform, wgsl, wgslFn } from 'three/tsl'

// Project local-Z endpoints onto mean sea level once per update. Keeping
// the light-space width avoids turning long low-sun shadows into thin rods.
export function silhouette(out:Vector4,hub:Vector3,heading:number,ray:Vector3,
  x:number,y:number,z:number,endY:number,endZ:number){
  const c=Math.cos(heading),s=Math.sin(heading)
  const a=(hub.y+y)/Math.max(.02,ray.y),b=(hub.y+endY)/Math.max(.02,ray.y)
  out.set(hub.x+c*x+s*z-ray.x*a,hub.z-s*x+c*z-ray.z*a,
          hub.x+c*x+s*endZ-ray.x*b,hub.z-s*x+c*endZ-ray.z*b)
}

const projected=wgsl(`
fn lightPlane(q:vec2f,ray:vec3f)->vec2f{
  return q-ray.xz*(dot(ray.xz,q)/(1.+ray.y));
}
fn airCapsule(p:vec2f,ends:vec4f,ray:vec3f,width:vec2f,fade:f32)->f32{
  let a=lightPlane(p-ends.xy,ray);
  let b=lightPlane(ends.zw-ends.xy,ray);
  let u=saturate(dot(a,b)/max(1e-6,dot(b,b)));
  let d=length(a-b*u)-mix(width.x,width.y,u);
  return 1.-smoothstep(-fade,fade,d);
}`)
const occlude=wgslFn(`fn airShadow(p:vec3f,ray:vec3f,hull:vec4f,tail:vec4f,
    port:vec4f,starboard:vec4f,origin:vec3f)->f32{
  let q=p.xz-p.y*ray.xz/max(.02,ray.y);
  let spread=.083+.005*max(0.,origin.y-p.y)/max(.05,ray.y);
  let body=airCapsule(q,hull,ray,vec2f(.87,1.13),spread);
  let boom=airCapsule(q,tail,ray,vec2f(.17,.48),spread);
  let a=airCapsule(q,port,ray,vec2f(.285),spread);
  let b=airCapsule(q,starboard,ray,vec2f(.285),spread);
  let blades=1.-smoothstep(6.28,7.,distance(q,origin.xz));
  let steel=max(max(body,boom),max(a,b));
  return mix(steel,1.,blades*.082)*smoothstep(.014,.089,ray.y)*smoothstep(0.,1.,origin.y-p.y);
}`,[projected])

export function aircraftShadow(){
  const hull=uniform(new Vector4()),tail=uniform(new Vector4())
  const port=uniform(new Vector4()),starboard=uniform(new Vector4())
  const origin=uniform(new Vector3()),ray=uniform(new Vector3())
  return {
    sample:(p:Node<'vec3'>)=>occlude({p,hull,tail,port,starboard,origin,ray}) as Node<'float'>,
    update(hub:Vector3,heading:number,sun:Vector3){
      const u=ray.value.copy(sun).normalize()
      u.y=Math.max(0,u.y)
      const k=hub.y/Math.max(.02,u.y)
      origin.value.set(hub.x-u.x*k,hub.y,hub.z-u.z*k)
      silhouette(hull.value,hub,heading,u,0,-1.92,-2,-2.02,2.46)
      silhouette(tail.value,hub,heading,u,0,-.87,-8.46,-1.44,-2)
      for(const side of [-1,1]){
        silhouette((side>0?port:starboard).value,hub,heading,u,side*1.5,-3.39,-1.85,-3.32,2.13)
      }
    },
  }
}
