import {instanceIndex,storage,vec3,vec4,cameraViewMatrix,wgslFn} from 'three/tsl'
import type {Node} from 'three/webgpu'
import type {ParticleEllipsoids} from './ellipsoids.js'

/** The buffers are live GPU state. Validate the layout without inspecting
 * stale host-side copies or taking ownership of any simulation resources. */
export function principalAxes(shape:ParticleEllipsoids,count:number){
  for(const a of [shape.centers,shape.radii,shape.rotations]){
    if(a?.itemSize!==4||a.count!==count||!(a.array instanceof Float32Array))
      throw RangeError('Expected one packed float32 vec4 per particle in each ellipsoid buffer')
  }
  const rotation=storage(shape.rotations,'vec4').toReadOnly().element(instanceIndex)
  const r=storage(shape.radii,'vec4').toReadOnly().element(instanceIndex)
  function axis(unit:Node<'vec3'>,extent:Node<'float'>){
    const a=viewAxis({unit,rotation,view:cameraViewMatrix}) as Node<'vec3'>
    return vec4(a,extent)
  }
  return {u:axis(vec3(1,0,0),r.x),v:axis(vec3(0,1,0),r.y),w:axis(vec3(0,0,1),r.z)}
}

// Quaternion is local to world. Apply the same Z reflection as the
// centre and rays *after* the camera transform. Directions ignore translation.
const viewAxis=wgslFn(`fn particleViewAxis(unit:vec3f,rotation:vec4f,view:mat4x4f)->vec3f{
  let q=rotation.xyz;
  let a=unit+2.*cross(q,cross(q,unit)+rotation.w*unit);
  let dir=view*vec4f(a,0.);
  return vec3f(dir.xy,-dir.z);
}`)

// For axis i and distance z, a tangent plane with slope m obeys
// (c_i - m c_z)^2 = |row_i - m row_z|^2, where rows are from R diag(r).
// Expand the discriminant before evaluation to avoid cancellation between
// two terms of order depth^4 for small distant droplets.
export const ellipsoidCorner=wgslFn(`fn ellipsoidCorner(
  c:vec4f,u:vec4f,v:vec4f,w:vec4f,q:vec2f,projection:mat4x4f,clip:vec4f
)->vec4f{
  let radii=c.w*vec3f(u.w,v.w,w.w);
  let z=vec3f(u.z,v.z,w.z)*radii;
  let zz=dot(z,z);
  let extent=sqrt(zz);
  if(c.z+extent<=clip.x || c.z-extent>=clip.y){return vec4f(2.,2.,2.,1.);}
  if(c.z<=1.001*extent){return vec4f(q,.5,1.);}
  let x=vec3f(u.x,v.x,w.x)*radii;
  let y=vec3f(u.y,v.y,w.y)*radii;
  let ii=vec2f(dot(x,x),dot(y,y));
  let iz=vec2f(dot(x,z),dot(y,z));
  let denom=c.z*c.z-zz;
  let root=sqrt(max(vec2f(0.),ii*denom+c.xy*(c.xy*zz-2.*c.z*iz)+iz*iz));
  let slope=(c.xy*c.z-iz+q*root)/denom;
  let ndc=slope*vec2f(projection[0].x,projection[1].y)-projection[2].xy;
  return vec4f(clamp(ndc,vec2f(-1.01),vec2f(1.01)),.5,1.);
}`)

// Transform the ray into the spherical metric without normalizing it:
// the ray parameter remains eye depth, including near and opaque clips.
// Return a chord in world metres, not in the stretched particle metric.
// A unit product of principal stretches preserves the kernel normalization.
export const ellipsoidHit=wgslFn(`fn ellipsoidHit(
  c:vec4f,u:vec4f,v:vec4f,w:vec4f,st:vec2f,frustum:vec4f,clip:vec4f,solid:texture_depth_2d
)->vec4f{
  let ray=vec3f(st*frustum.xy+frustum.zw,1.);
  let metric=mat3x3f(u.xyz,v.xyz,w.xyz);
  let scale=1./vec3f(u.w,v.w,w.w);
  let centre=(c.xyz*metric)*scale;
  let dir=(ray*metric)*scale;
  let inv=1./dot(dir,dir);
  let closest=dot(dir,centre)*inv;
  let delta=dir*closest-centre;
  let h=c.w*c.w-dot(delta,delta);
  if(h<=0.){discard;}
  let halfDepth=sqrt(max(0.,h*inv));
  let d=textureLoad(solid,vec2i(st*vec2f(textureDimensions(solid))),0);
  let obstacle=clip.w/(d+clip.z);
  let front=max(clip.x,closest-halfDepth);
  let back=min(obstacle,closest+halfDepth);
  if(back<=front){discard;}
  return vec4f(front,-clip.z+clip.w/front,(back-front)*length(ray),sqrt(h)/c.w);
}`)
