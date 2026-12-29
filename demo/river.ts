import {drift} from './drift'
import { Color,type Scene } from 'three/webgpu'
import { createRiverField, createRiverSurface, createRiverState, createRiverSpray, createWetness } from '../src'
import { createRiverTerrain, riverBed, riverCenter } from './river-terrain'
import type { Runtime } from './runtime'

const elevation=(_x:number,z:number)=>2.45-3*z/64

export function initialRiver(){
  const bed=new Float32Array(128*256)
  const stage=new Float32Array(bed.length)
  for(let i=0;i<bed.length;i++){
    const x=(i%128+.5)*.25-16, z=(Math.floor(i/128)+.5)*.25-32
    bed[i]=riverBed(x,z)
    stage[i]=elevation(x,z)
  }
  return createRiverState(bed,stage,{velocityZ:2.35})
}

export function createReach(scene:Scene,transmission:boolean,reflections:boolean,high=true,medium=false):Runtime {
  const field=createRiverField(initialRiver(),{inletStage:3.6,manning:.026})
  const leaves=high?drift(scene,field.state,128,256,.25):undefined
  const film=createWetness(field.state,{drySeconds:5})
  const land=createRiverTerrain(scene,film.wetness)
  let settled=false
  const ready=land.ready.then(()=>{settled=true})
  const surface=createRiverSurface(scene,field,{
    detailedRapids:high||medium?'whitewater':false,quality:medium?'medium':'high',
    // Approximate the canopy as static in the rippled planar reflection.
    staticBanks:high||medium?()=>settled:undefined,
    lighting:{scattering:new Color(.007,.086,.082),absorption:new Color(1.74,.82,.67)},
    transmission,reflections,centerline:riverCenter,grade:3/64,stage:2.45,
  })
  const spray=high||medium?undefined:createRiverSpray(scene,field)
  let time=0
  return {
    ready,
    get time(){return time},
    boat:()=>null,
    step(renderer,dt,_wake,flow){
      field.setInlet(3+.6*flow,2.5*Math.sqrt(flow))
      field.step(renderer,dt)
      film.step(renderer,Math.min(dt,.05))
      leaves?.step(renderer,Math.min(dt,.05))
      time+=Math.min(dt,.05)
    },
    prepare(renderer,camera,enabled){
      // Establish the tongues before the first view of the reach.
      if(field.time===0){
        for(let i=0;i<12;i++)field.step(renderer,.05)
        film.step(renderer,0)
      }
      if(enabled)spray?.prepare(renderer,camera)
    },
    update(renderer,_offset,showSpray,foam){
      land.update(time)
      surface.update(renderer,time,{foam,spray:showSpray})
      spray?.update(renderer,time,{enabled:showSpray})
    },
    cameraFloor:land.cameraFloor,
    elevation,
    splash(x,z,strength){
      if(Math.abs(x)<16 && riverBed(x,z)<elevation(x,z))field.splash(x,z,strength)
    },
    grid:[128,256],
    transmission,reflections,
    dispose(){leaves?.dispose();spray?.dispose();surface.dispose();land.dispose();film.dispose();field.dispose()},
  }
}
