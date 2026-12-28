import type { PerspectiveCamera, Scene, Vector3, WebGPURenderer } from 'three/webgpu'
import type { createParticleField } from '../src/particles/field'
import { createParticleRenderer } from '../src/particles/renderer'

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
