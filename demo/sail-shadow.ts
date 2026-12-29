import {Vector3, type Node} from 'three/webgpu'
import {cameraPosition,positionWorld,uniform,wgsl,wgslFn} from 'three/tsl'
import type {createSloop} from './sloop'
import type {createOcean} from '../src'

const edges=wgsl(`
fn shadeEdge(p:vec2f,a:vec2f,b:vec2f)->f32{
  let d=b-a;
  return dot(p-a,vec2f(-d.y,d.x))/max(.001,length(d));
}
fn sailCover(p:vec2f,a:vec2f,b:vec2f,c:vec2f,blur:f32)->f32{
  let side=shadeEdge(a,b,c);
  let d=vec3f(shadeEdge(p,a,b),shadeEdge(p,b,c),shadeEdge(p,c,a))*sign(side);
  return smoothstep(-blur,blur,min(min(d.x,d.y),d.z))*smoothstep(0.,.38,abs(side));
}`)

const shade=wgslFn(`fn castRig(p:vec3f,slope:vec2f,n:vec3f,eye:vec3f,
    a:vec2f,b:vec2f,c:vec2f,d:vec2f,e:vec2f,f:vec2f,
    stern:vec2f,bow:vec2f)->vec3f{
  let st=p.xz-p.y*slope;
  // Integrate lost sunlight along the submerged view ray. At depth the
  // entry point moves toward the sun, with a broader penumbra as the
  // short waves refract neighbouring shafts in different directions.
  let view=normalize(eye-p);
  let eyeRay=refract(-view,n,.75);
  let sunRay=refract(-normalize(vec3f(slope.x,1.,slope.y)),n,.75);
  let shift=eyeRay.xz/max(.32,-eyeRay.y)-sunRay.xz/max(.32,-sunRay.y);
  let ripple=clamp(n.xz,vec2f(-.42),vec2f(.42));
  var shade=0.;
  for(var i=0;i<3;i++){
    let depth=.18+.41*f32(i*i);
    let q=st+depth*shift+ripple*(.34+.78*depth);
    let w=.39+.69*depth;
    let cover=sailCover(q,a,b,c,w)+.81*sailCover(q,d,e,f,w);
    shade+=min(1.,cover)*(.46-.13*f32(i));
  }
  let axis=bow-stern;
  let u=saturate(dot(st-stern,axis)/max(.01,dot(axis,axis)));
  let beam=length(st-mix(stern,bow,u));
  let width=.61+.33*sin(3.14159*u)-.42*u*u;
  let hull=1.-smoothstep(.55*width,width+.42,beam);
  let ambient=1.-vec3f(.76,.61,.50)*hull;
  let transmission=1.-pow(1.-saturate(dot(view,n)),5.);
  return mix(vec3f(1.),ambient*(1.-vec3f(.34,.26,.19)*shade),transmission);
}`,[edges])

/** Project the three corners of each sail onto the moving water surface.
 * Use actual sheet positions so port and starboard tacks match the cloth. */
export function sailShadow(rig:ReturnType<typeof createSloop>,ocean:ReturnType<typeof createOcean>,{x,y,z}:Vector3){
  const sun=new Vector3(x/y,0,z/y)
  const lights=Array.from({length:8},()=>uniform(new Vector3()))
  const material=ocean.mesh.material
  const occlusion=shade(positionWorld,uniform(sun).xz,ocean.opticalNormal,cameraPosition,...lights.map(n=>n.xz)) as Node<'vec3'>
  material.colorNode=(material.colorNode as Node<'vec3'>).mul(occlusion)
  return ()=>{
    rig.root.updateMatrix()
    for(let i=0;i<8;i++){
      const vertex=lights[i].value
      if(i<6){
        const p=(i<3?rig.main:rig.jib).attributes.position
        const j=i%3===0?0:i%3===1?rig.footCount-1:p.count-rig.footCount
        vertex.fromBufferAttribute(p,j)
      }else vertex.set(0,.47,i===6?-2.64:2.95)
      vertex.applyMatrix4(rig.root.matrix)
      vertex.addScaledVector(sun,-vertex.y)
    }
  }
}
