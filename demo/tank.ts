import {createBounce,createGPUBounce} from './bounce'
import { createParticleCaustics } from '../src/particles/caustics'
import { createParticleRenderer } from '../src/particles/renderer'
import { Color, type Scene, Vector3 } from 'three/webgpu'
import { createGridField } from '../src/particles/flip'
import { createParticleField } from '../src/particles/field'
import { createParticleView, laboratorySky } from './particle-view'
import { createTankroom } from './tankroom'
import type { Runtime } from './runtime'

export function createTank(scene:Scene,spacing?:number,anisotropy=false,bounce:boolean|'gpu'=false,flow=1):Runtime{
  const game=bounce==='gpu'?createGPUBounce(spacing,anisotropy):bounce?createBounce(spacing,anisotropy):undefined
  const field=game?.field??(spacing===undefined?createGridField({spacing:4/68,anisotropy,impactor:true,
    domain:{min:[-3,0,-2],max:[3,4,2]},
    fill:[{min:[-3,0,-2],max:[-.36,3.08,2]},{min:[-3,0,-2],max:[3,.44,2]}],
  }):createParticleField({spacing,aeration:true,anisotropy}))
  const sun=new Vector3(-.70,.57,-.43)
  const light=createParticleCaustics(field.positions,{spacing:field.spacing,min:[-3,0,-2],max:[3,4,2]})
  const room=createTankroom(scene,light.sample,field.gpuBody)
  let previous=-1
  const surface=createParticleView(scene,field,sun,(positions,options)=>
    createParticleRenderer(positions,{...options,velocities:field.velocities,
      submerged:spacing===undefined?room.striker:undefined,
      glass:spacing===undefined?{min:[-3,0,-2],max:[3,4,2],runoff:true,get time(){return field.time}}:undefined,
      microbubbles:'spray',lighting:{
        environment:spacing===undefined?laboratorySky(false,!!game):undefined,
        absorption:new Color(.33,.112,.075),scattering:new Color(.012,.049,.062),foam:.72,
      }}))
  return {
    get time(){return field.time},
    bounce:game,
    readings:game?()=>game.readings(flow):undefined,
    grab:game?undefined:{sphere:()=>field.impact(),move:field.setImpactor,release:field.releaseImpactor},
    boat:()=>null,
    step(renderer,dt){(game?.body??field).step(renderer,dt)},
    update(_renderer,_offset,_spray,_foam,power){flow=power;room.update(field.time,field.gpuBody?undefined:field.impact())},
    renderSpheres:surface.renderSpheres,
    render(renderer,camera){
      if(field.time!==previous){
        field.updateEllipsoids(renderer)
        light.update(renderer,0,{direction:sun})
        previous=field.time
      }
      surface.render(renderer,scene,camera)
    },
    cameraFloor:()=>1.3,elevation:()=>game?.level??0,
    splash(x,z){if(game&&Math.abs(x)<=3&&Math.abs(z)<=2)game.launch(flow,x,z)},
    grid:field.count,transmission:true,reflections:true,
    dispose(){game?.body?.dispose();room.dispose();light.dispose();surface.dispose();field.dispose()},
  }
}
