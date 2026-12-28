import { type Scene } from 'three/webgpu'
import { createRiverField, createRiverSurface, createRiverSpray } from '../src'
import { createBackwash } from '../src/backwash'
import { cove, tidalBed, tidalState, incoming } from './tidal-bed'
import { createStacks } from './stacks'
import { createIntertidal } from './tidal-sand'
import type { Runtime } from './runtime'

export function createCove(scene:Scene,transmission:boolean,reflections:boolean):Runtime{
  const field=createRiverField(tidalState(),{...cove,inletStage:0,inletSpeed:0,outletClosed:true})
  const film=createBackwash(field.state,{drySeconds:5.1})
  const beach=createIntertidal(scene,film.film,field.foam)
  const rocks=createStacks(scene)
  const surface=createRiverSurface(scene,field,{...cove,transmission,reflections,backwash:film.film})
  const spray=createRiverSpray(scene,field,cove)
  let tick=0,carry=0,initialized=false
  return {
    get time(){return tick/60},
    boat:()=>null,
    step(renderer,dt,_wake,flow){
      carry+=Math.min(dt,.05)*60
      while(carry>=1-1e-9){
        const {stage,speed}=incoming(tick/60,flow)
        field.setInlet(stage,speed)
        field.step(renderer,1/60)
        film.step(renderer,1/60)
        initialized=true
        tick++
        carry=Math.max(0,carry-1)
      }
    },
    prepare(renderer,camera,showSpray){
      if(!initialized){film.step(renderer,0);initialized=true}
      if(showSpray)spray.prepare(renderer,camera)
    },
    update(renderer,_phase,showSpray,foam){
      beach.update(tick/60,foam)
      surface.update(renderer,tick/60,{foam})
      spray.update(renderer,tick/60,{enabled:showSpray})
    },
    cameraFloor:(x,z)=>Math.max(1.42,tidalBed(x,z)+.58,rocks.cameraFloor(x,z)),
    elevation:(x,z)=>Math.max(0,tidalBed(x,z)),
    splash(x,z,strength){if(tidalBed(x,z)<1)field.splash(x,z,strength)},
    grid:[cove.width,cove.height],
    transmission,reflections,
    dispose(){spray.dispose();surface.dispose();rocks.dispose();beach.dispose();film.dispose();field.dispose()},
  }
}
