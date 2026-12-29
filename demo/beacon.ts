import {skerryLedge,copingWater} from './beacon-ledge'
import {createHeadlands} from './headlands'
import {createSpindrift} from '../src/spindrift'
import {Vector2} from 'three/webgpu'
import {createLighthouseBeam} from './lighthouse-beam'
import type { Scene } from 'three/webgpu'
import { createRiverField, createRiverSurface,createFloodSpray } from '../src'
import { createImpactPlumes } from '../src/impact-plumes'
import { createWetness } from '../src/wetness'
import { headland,skerryBed,stormInlet,stormState,towerX } from './beacon-bed'
import { createStormWeather,stormSun } from './beacon-weather'
import { createLighthouse } from './lighthouse'
import type {Runtime} from './runtime'

export function createBeacon(scene:Scene,transmission:boolean,reflections:boolean,initialFlow=1,highQuality=true):Runtime{
  const field=createRiverField(stormState(initialFlow,highQuality),{...headland,manning:.031,inletStage:0,inletSpeed:0,outletStage:0})
  const film=createWetness(field.state,{drySeconds:12})
  const weather=createStormWeather(scene,field.state,film.wetness,highQuality)
  const ledge=highQuality?skerryLedge(scene):null
  const fall=highQuality?copingWater(scene,field.state,film.wetness):null
  const tower=createLighthouse(scene)
  const coast=createHeadlands(scene,highQuality)
  const beam=createLighthouseBeam(scene)
  const caps=createSpindrift(field,{...headland,drift:new Vector2(.21,.48),sunAt:weather.sunAt})
  const surface=createRiverSurface(scene,field,{...headland,
    transmission,reflections,lighting:weather.lighting,sun:stormSun,sunAt:weather.sunAt,shade:(p,c)=>weather.shade(p,caps.shade(p,c)),reflectionHeight:7})
  const plumes=createImpactPlumes(scene,field,{...headland,windTorn:highQuality})
  const spume=createFloodSpray(scene,field,{...headland,lighting:weather.lighting,sunAt:weather.sunAt})
  let tick=0,pending=0,initialized=false,enabled=true
  return {
    ready:Promise.all([ledge?.ready,weather.ready]).then(()=>{}),
    get time(){return tick/60},
    boat:()=>null,
    step(renderer,dt,_wake,flow,camera){
      pending+=Math.min(.05,dt)*60
      while(pending>=1-1e-9){
        const {stage,speed}=stormInlet(tick/60,flow,highQuality)
        field.setInlet(stage,speed)
        field.step(renderer,1/60)
        film.step(renderer,1/60)
        caps.step(renderer,1/60)
        initialized=true
        tick++
        pending=Math.max(0,pending-1)
        if(enabled){
          plumes.update(renderer,tick/60)
          plumes.prepare(renderer,camera)
        }
      }
    },
    prepare(renderer,camera,show){
      enabled=show
      if(!initialized){film.step(renderer,0);caps.step(renderer,0);initialized=true}
      plumes.update(renderer,tick/60,{enabled:show})
      spume.update(renderer,tick/60,{enabled:show})
      if(show){plumes.prepare(renderer,camera);spume.prepare(renderer,camera)}
    },
    update(renderer,_phase,_show,foam){
      weather.update(tick/60,foam,renderer)
      caps.update(renderer,tick/60,{foam})
      fall?.update(tick/60)
      tower.update(tick/60)
      coast.update(tick/60)
      beam.update(tick/60)
      surface.update(renderer,tick/60,{foam})
    },
    cameraFloor(x,z){return Math.hypot(x-towerX,z)<3.1?18.3:Math.max(3.15,skerryBed(x,z)+2.2)},
    elevation:(x,z)=>Math.max(0,skerryBed(x,z)),
    splash(x,z,strength){if(Math.max(Math.abs(x),Math.abs(z))<25.5&&skerryBed(x,z)<1)field.splash(x,z,strength)},
    grid:[headland.width,headland.height],transmission,reflections,
    dispose(){
      spume.dispose();plumes.dispose();surface.dispose();caps.dispose();coast.dispose();beam.dispose();tower.dispose()
      ledge?.dispose();fall?.dispose()
      weather.dispose();film.dispose();field.dispose()
    },
  }
}
