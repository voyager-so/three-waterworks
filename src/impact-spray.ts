import type { Node } from 'three/webgpu'
import { cameraWorldMatrix, positionGeometry, wgsl, wgslFn } from 'three/tsl'

// Solve dv/dt = gravity + drag * (wind - v) exactly from the birth
// sample. Small drops entrain quickly, larger ones keep their momentum.
export const impactKernel=wgsl(`
fn impactDrop(origin:vec3f,velocity:vec3f,energy:f32,age:f32,wind:vec3f,
    seed:vec3f,q:vec2f,cam:mat4x4f)->vec4f{
  let size=seed.z*seed.z*seed.z;
  let radius=.0018+.011*size;
  let drag=3.8/(1.+7.*size);
  let kick=velocity*(.62+.62*seed.x)+vec3f(seed.y-.5,0.,.5-seed.z)*velocity.y*.54;
  let terminal=wind+vec3f(0.,-9.81/drag,0.);
  let decay=exp(-drag*age);
  let travel=terminal*age+(kick-terminal)*((1.-decay)/drag);
  let speed=mix(terminal,kick,decay);
  let d=vec2f(dot(cam[0].xyz,speed),dot(cam[1].xyz,speed));
  let axis=d/max(.001,length(d));
  let xy=radius*(q+axis*dot(q,axis)*min(2.4,length(d)*.32));
  let center=origin+travel;
  let fade=smoothstep(0.,.06,travel.y)*smoothstep(.18,.83,distance(center,cam[3].xyz));
  return vec4f(center+cam[0].xyz*xy.x+cam[1].xyz*xy.y,fade*saturate(energy));
}
`)

/** Vertex node for an instanced 2x2 quad, returning world xyz and opacity.
 * Supply the launch position in metres, upward exit velocity and wind in m/s,
 * normalized energy, seconds since launch and three stable randoms in [0,1].
 * Keep the birth sample fixed in flight. Use an identity model transform. */
export function impactSpray(sample:{
  origin:Node<'vec3'>,velocity:Node<'vec3'>,energy:Node<'float'>,age:Node<'float'>,
  wind:Node<'vec3'>,seed:Node<'vec3'>,
}){
  return drop({...sample,q:positionGeometry.xy,cam:cameraWorldMatrix}) as Node<'vec4'>
}

const drop=wgslFn(`fn sprayVertex(origin:vec3f,velocity:vec3f,energy:f32,age:f32,
  wind:vec3f,seed:vec3f,q:vec2f,cam:mat4x4f)->vec4f{
  return impactDrop(origin,velocity,energy,age,wind,seed,q,cam);
}`,[impactKernel])
