import {Color,type Scene} from 'three/webgpu'
import {createRiverField,createWetness,createRiverSurface,createRiverDrag,createWheelSpray} from '../src'
import {createFordTerrain,fordGrid,fordBed,fordGrade} from './ford-bed'
import {fordCurtains} from './ford-spray'
import {createTruck} from './truck'
import {createTruckShadow} from './ford-light'
import {createFordMotion,truckSections} from './ford-motion'
import {createFordGround,fordBanks} from './ford-ground'
import {createValley,valleySun} from './valley'
import {fordStones} from './ford-rocks'
import type {Runtime} from './runtime'

export function createFord(scene:Scene,transmission:boolean,reflections:boolean,high=true):Runtime{
  const stones=fordStones()
  const {geometry,state}=createFordTerrain(stones.mesh)
  const field=createRiverField(state,{...fordGrid,manning:.055,
    inletStage:13.9375*fordGrade,inletSpeed:1.06,outletStage:-13.9375*fordGrade})
  const banks=fordBanks()
  const valley=createValley(scene,field.state,banks.ferns)
  const shadow=createTruckShadow(valley.sunAt)
  const film=createWetness(field.state,{drySeconds:15})
  const terrain=createFordGround(scene,geometry,film.wetness,shadow.sunAt,banks,high)
  stones.addTo(scene,shadow.sunAt)
  const truck=createTruck(scene,high),motion=createFordMotion()
  const drag=createRiverDrag(field.state,{...fordGrid,sections:truckSections})
  const curtains=high?fordCurtains(scene):undefined
  const wheels=createWheelSpray(scene,field.state,fordGrid)
  const surface=createRiverSurface(scene,field,{
    detailedRapids:high,lighting:{scattering:new Color(.013,.082,.064),absorption:new Color(1.46,.74,.59)},
    ...fordGrid,grade:fordGrade,
    sun:valleySun,sunAt:shadow.sunAt,shade:valley.shade,reflectionHeight:1.4,transmission,reflections})
  let tick=0,carry=0,pose=motion.initial,initialized=false,show=true
  function place(){
    shadow.update(pose)
    truck.root.position.set(pose.x,pose.y,pose.z)
    truck.root.rotation.set(pose.pitch,pose.heading,pose.roll,'YXZ')
    truck.update(pose.odometer,tick/60,high)
  }
  place()
  return {
    ready:Promise.all([valley.ready,terrain.ready]).then(()=>{}),
    get time(){return tick/60},
    pilot:motion.pilot,driving:true,boat:()=>null,focus:()=>truck.root.position,
    step(renderer,dt,wake,flow,camera){
      carry+=Math.min(.05,dt)*60
      while(carry>=1-1e-9){
        pose=motion.advance(flow)
        if(wake)drag.apply(renderer,{body:pose})
        field.step(renderer,1/60)
        film.step(renderer,1/60)
        tick++
        initialized=true
        if(curtains){
          place()
          curtains.step(truck.root,tick/60,pose.speed)
        }
        if(show){
          wheels.update(renderer,tick/60,{vehicle:pose})
          wheels.prepare(renderer,camera)
        }
        carry=Math.max(0,carry-1)
      }
    },
    prepare(renderer,camera,enabled){
      show=enabled
      curtains?.show(enabled)
      if(!initialized){film.step(renderer,0);initialized=true}
      wheels.update(renderer,tick/60,{vehicle:pose,enabled})
      if(enabled)wheels.prepare(renderer,camera)
    },
    update(renderer,_phase,_enabled,foam){
      place()
      terrain.update?.(tick/60)
      valley.update(tick/60)
      surface.update(renderer,tick/60,{foam})
    },
    cameraFloor:(x,z)=>Math.max(.65,fordBed(x,z)+.55),
    elevation:(x,z)=>Math.max(fordBed(x,z),-fordGrade*z),
    splash(x,z,strength){if(Math.abs(z)<13.9&&Math.abs(x)<10)field.splash(x,z,strength)},
    grid:[fordGrid.width,fordGrid.height],transmission,reflections,
    dispose(){
      curtains?.dispose();surface.dispose();wheels.dispose();drag.dispose()
      terrain.dispose();stones.dispose();valley.dispose();truck.dispose()
      geometry.dispose();film.dispose();field.dispose()
    },
  }
}
