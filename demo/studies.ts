import { createPilot, type Pilot } from './pilot'
import { Color, type Scene, type WebGPURenderer } from 'three/webgpu'
import { createCascade, createFeeder, createRain, type BoatState, type OceanOptions, type InteractionField } from '../src'
import { createSurf } from '../src/surf'
import { createBeach } from './beach'
import { createScenery, route } from './scenery'

import { createGorge } from './gorge'

type StudyControls={jets?:boolean,rain?:boolean,wake?:boolean,flow?:boolean,sky?:boolean,phase?:boolean}
function study<T extends string>(id:T,name:string,follow:string,controls:StudyControls={}){
  return {id,name,follow,controls}
}

export const studies = [
  study('reef','Azure passage','Chase',{wake:true}),
  study('storm','Northern swell','Chase',{wake:true,rain:true}),
  study('sunset','Last light','Chase',{wake:true}),
  study('surf','Point break','Alongshore',{phase:true}),
  study('cascade','Basalt falls','Flyby',{flow:true}),
  study('river','Amber rapids','Upriver',{flow:true}),
  study('offshore','Open Atlantic','Drift',{sky:true}),
  study('rescue','Rescue run','Chase',{sky:true,wake:true}),
  study('dive','Below the reef','Dive'),
  study('bath','The cistern','Gallery',{jets:true}),
  study('port','Evening harbor','Tracking',{wake:true}),
  study('ice','Drift ice','Glide'),
  study('race','Sunset sprint','Chase',{wake:true}),
  study('tank','Dam break','Arc'),
  study('passage','Outer passage','Chase',{wake:true,sky:true}),
  study('tide','Black arch','Shoreline',{flow:true}),
  study('ballast','Ballast tank','Inspection',{flow:true}),
  study('airlift','Rotor wash','Flyby',{flow:true,wake:true,sky:true}),
  study('flood','Floodgate','Follow surge',{flow:true}),
  study('beacon','Storm watch','Fly around',{flow:true}),
  study('ford','River crossing','Track vehicle',{flow:true,wake:true}),
  study('flume','Impact flume','Downstream'),
  study('night','Living light','Alongside',{wake:true}),
  study('sail','Sea trial','Chase',{wake:true,flow:true}),
  study('coast','Breakwater Bay','On the sand'),
  study('flats','The turning tide','Along the bars'),
  study('cargo','Spilled cargo','Salvage run',{wake:true}),
] as const
export type StudyID=typeof studies[number]['id']

/** Studies own their scenery and motion. The lab owns the renderer, common
 * ocean, navigation, and a single clock for both play and frame stepping. */
interface Study {
  pilot?:Pilot
  options: OceanOptions
  boat(t:number):BoatState|null
  update(renderer:WebGPURenderer,t:number,spray:boolean,foam:number,swellTime:number,flow:number):void
  drive?(pool:InteractionField,flow:number):void
  cameraFloor(x:number,z:number,sightLine?:boolean):number
  dispose():void
}
export function createStudy(scene:Scene, id:Exclude<StudyID,'river'|'offshore'|'rescue'|'dive'|'bath'|'port'|'ice'|'race'|'tank'|'passage'|'tide'|'ballast'|'airlift'|'flood'|'beacon'|'ford'|'flume'|'night'|'sail'|'coast'|'flats'|'cargo'>, allowTransmission:boolean,shoaling=false,coarse=false):Study {
  if(id==='cascade'){
    const gorge=createGorge(scene)
    const cascade=createCascade(scene,{quality:coarse?'low':'high'})
    const river=createFeeder(scene,{rocks:[{x:-2.3,z:-10,radius:.55},{x:1.4,z:-16,radius:.55}]})
    return {
      options:{style:'reef',swellScale:.1,rocks:gorge.rocks,transmission:allowTransmission},
      boat:()=>null,
      drive(pool,discharge){cascade.drive(pool,{discharge})},
      update(renderer,t,spray,foam,_swellTime,flow){
        gorge.update(t)
        cascade.update(renderer,t,{spray,foam,discharge:flow})
        river.update(renderer,t,{discharge:flow})
      },
      cameraFloor:gorge.cameraFloor,
      dispose(){river.dispose();cascade.dispose();gorge.dispose()},
    }
  }
  if(id==='surf'){
    const beach=createBeach(scene)
    const lighting={deepColor:new Color(.013,.061,.09),shallowColor:new Color(.062,.315,.296),
      scattering:new Color(.086,.351,.335),foam:.83}
    const surf=createSurf(scene,{lighting})
    return {
      options:{style:'reef',lighting,shoreline:{start:-3,end:5.5},transmission:allowTransmission,volumetricSky:true},
      boat:()=>null,
      update(renderer,t,spray,foam,swellTime){
        beach.update(t)
        surf.update(renderer,t,{spray,foam,swellTime})
      },
      cameraFloor:beach.cameraFloor,
      dispose(){surf.dispose();beach.dispose()},
    }
  }
  const transmission=id==='reef' && allowTransmission
  const rain=id==='storm'?createRain():undefined
  if(rain)scene.add(rain.mesh)
  const coast=createScenery(scene,id,{seabed:transmission,rain,shoaling})
  const pilot=createPilot(route,coast.rocks,coast.marks)
  return {
    pilot,
    options:{style:id,shoaling:coast.shoaling,windRipples:true,foamHistory:id==='reef',rocks:coast.rocks,transmission,volumetricSky:true,rain},
    boat:t=>pilot.pose??route(t),
    update(renderer,t){rain?.update(renderer,t);coast.update(t,pilot.pose)},
    cameraFloor:coast.cameraFloor,
    dispose(){rain?.dispose();coast.dispose()},
  }
}
