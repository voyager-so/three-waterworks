import {wgslFn} from 'three/tsl'
import type { Node, PerspectiveCamera, Scene, Vector3, WebGPURenderer } from 'three/webgpu'
import type { createParticleField } from '../src/particles/field'
import { createParticleRenderer } from '../src/particles/renderer'

// Off-screen reflections of the high side windows and roof trusses.
// Sun glints and visible instruments come from the particle compositor.
const windows=wgslFn(`fn laboratoryReflection(r:vec3f,roof:f32)->vec3f{
  let side=r.yz/max(.09,-r.x);
  let height=smoothstep(.03,.14,side.x)*(1.-smoothstep(.91,1.06,side.x));
  // Broad luminous areas survive the large angular footprint of
  // a folding sheet. Limit the hard edges to the ends of the bank.
  let slots=(1.-smoothstep(.81,1.5,abs(side.y)))*height*smoothstep(.15,.46,-r.x);
  let u=r.xz/max(.08,r.y);
  let lights=(1.-smoothstep(.22,.56,abs(abs(u.x)-.61)))*
    (1.-smoothstep(.63,1.18,abs(u.y)))*smoothstep(.31,.89,r.y);
  let x=3.85*r.x/max(.51,-r.z);
  let mullions=mix(smoothstep(.027,.11,abs(fract(x+.5)-.5)),.863,smoothstep(.09,.74,fwidth(x)));
  let port=smoothstep(.51,.73,-r.z)*(1.-smoothstep(.039,.127,abs(r.y-.063)))*mullions;
  let wall=mix(vec3f(.029,.051,.053),vec3f(.16,.21,.256),smoothstep(-.28,.66,r.y));
  let warm=slots*vec3f(3.4,3.23,3.04)+port*vec3f(1.85,1.63,1.34);
  return wall+mix(warm,vec3f(3.1,3.51,3.9)*lights,roof);
}`)

// Ball drops retain the individual windows of the particle solver.
const dropWindows=wgslFn(`fn dropReflection(r:vec3f)->vec3f{
  let side=r.yz/max(.09,-r.x);
  let height=smoothstep(.03,.14,side.x)*(1.-smoothstep(.91,1.06,side.x));
  let slots=smoothstep(.18,.29,abs(fract(side.y*2.92+.5)-.5))*height*smoothstep(.13,.38,-r.x);
  let mullions=smoothstep(.027,.11,abs(fract(3.85*r.x/max(.51,-r.z)+.5)-.5));
  let port=smoothstep(.51,.73,-r.z)*(1.-smoothstep(.039,.127,abs(r.y-.063)))*mullions;
  let wall=mix(vec3f(.029,.051,.053),vec3f(.16,.21,.256),smoothstep(-.28,.66,r.y));
  let warm=slots*vec3f(6.1,4.94,3.64)+port*vec3f(1.85,1.63,1.34);
  return wall+warm;
}`)

export function laboratorySky(roof:boolean,drop=false){
  return (r:Node<'vec3'>)=>(drop?dropWindows({r}):windows({r,roof:Number(roof)})) as Node<'vec3'>
}

type Field=Pick<ReturnType<typeof createParticleField>,'positions'|'spacing'|'aeration'|'ellipsoids'>

// Both reconstructions borrow the same field. Only a manual comparison needs
// the second set of screen targets, and it can reuse them across capture ticks.
export function createParticleView(scene:Scene,field:Field,sun:Vector3,make=createParticleRenderer){
  const {positions,spacing,aeration,ellipsoids}=field
  const options={spacing,aeration,microbubbles:true,tracedRefraction:true,sun}
  const primary=make(positions,{...options,ellipsoids})
  let spheres:ReturnType<typeof make>|undefined
  let disposed=false
  function renderSpheres(renderer:WebGPURenderer,camera:PerspectiveCamera){
    if(disposed)throw Error('Particle view disposed')
    spheres??=make(positions,options)
    spheres.render(renderer,scene,camera)
  }
  return {
    render:primary.render,
    renderSpheres:ellipsoids?renderSpheres:undefined,
    dispose(){
      if(disposed)return
      disposed=true
      spheres?.dispose()
      primary.dispose()
    },
  }
}
