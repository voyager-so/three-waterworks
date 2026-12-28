import type { Scene } from 'three/webgpu'
import { createParticleCaustics } from '../src/particles/caustics'
import { createParticleField } from '../src/particles/field'
import { createParticleView } from './particle-view'
import { createFlumeLab, flumePlan, flumeSun, type FlumeLayout } from './flume-lab'
import type { Runtime } from './runtime'

export function createFlume(scene:Scene,layout?:FlumeLayout,spacing?:number,anisotropy=false):Runtime{
  const plan=flumePlan(layout,spacing)
  const field=createParticleField({...plan,anisotropy})
  const light=createParticleCaustics(field.positions,{spacing:field.spacing,...plan.domain})
  const lab=createFlumeLab(scene,plan,light.sample)
  const surface=createParticleView(scene,field,flumeSun)
  let previous=-1
  return {
    get time(){return field.time},
    boat:()=>null,
    step(renderer,dt){field.step(renderer,dt)},
    update(){},
    renderSpheres:surface.renderSpheres,
    render(renderer,camera){
      if(field.time!==previous){
        field.updateEllipsoids(renderer)
        light.update(renderer,0,{direction:flumeSun})
        previous=field.time
      }
      surface.render(renderer,scene,camera)
    },
    cameraFloor:()=>.2,elevation:()=>0,splash(){},
    grid:field.count,transmission:true,reflections:true,
    dispose(){lab.dispose();light.dispose();surface.dispose();field.dispose()},
  }
}
