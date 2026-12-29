import {panorama} from './panorama'
import {bowSheet} from './bow-sheet'
import {SUN} from '../src/waves'
import {createRockSpray} from '../src/rock-spray'
import type {Runtime,StudySetup} from './runtime'
import { createPilot, type Pilot } from './pilot'
import { Color, Vector3, type Scene, type WebGPURenderer } from 'three/webgpu'
import { createOcean, createCascade, createFeeder, createRain, type BoatState, type OceanOptions, type InteractionField } from '../src'
import type {WaterEnvironment} from '../src/lighting'
import { createSurf } from '../src/surf'
import { createBeach, breakLight } from './beach'
import { createScenery, route } from './scenery'

import { createGorge } from './gorge'

import type {StudyID} from './catalog'
export {studies,type StudyID} from './catalog'

/** Studies own their scenery and motion. The lab owns the renderer, common
 * ocean, navigation, and a single clock for both play and frame stepping. */
interface Study {
  ready?:Promise<void>
  pilot?:Pilot
  launch?:ReturnType<typeof createScenery>['boat']
  options: OceanOptions
  boat(t:number):BoatState|null
  update(renderer:WebGPURenderer,t:number,spray:boolean,foam:number,swellTime:number,flow:number):void
  drive?(pool:InteractionField,flow:number):void
  cameraFloor(x:number,z:number,sightLine?:boolean):number
  dispose():void
}
export function createStudy(scene:Scene, id:Exclude<StudyID,'river'|'offshore'|'rescue'|'dive'|'bath'|'port'|'ice'|'race'|'tank'|'passage'|'tide'|'ballast'|'airlift'|'flood'|'beacon'|'ford'|'flume'|'night'|'sail'|'coast'|'flats'|'cargo'|'galleon'>, allowTransmission:boolean,shoaling=false,coarse=false,high=!coarse,environment?:WaterEnvironment):Study {
  if(id==='cascade'){
    const gorge=createGorge(scene)
    const sun={direction:gorge.sun,color:new Color(1.23,1.04,.86)}
    const cascade=createCascade(scene,{lighting:{sun},quality:high&&!coarse?'high':'low'})
    const river=createFeeder(scene,{lighting:{sun},rocks:[{x:-2.3,z:-10,radius:.55},{x:1.4,z:-16,radius:.55}]})
    return {
      ready:gorge.ready,
      options:{style:'reef',swellScale:.1,rocks:gorge.rocks,transmission:allowTransmission,
        lighting:{sun,deepColor:new Color(.005,.063,.061),shallowColor:new Color(.009,.107,.081),
          scattering:new Color(.036,.23,.17),absorption:new Color(.69,.29,.245)}},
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
    const beach=createBeach(scene,high)
    const lighting={...breakLight,environment}
    const surf=createSurf(scene,{lighting,quality:high?'high':'low'})
    return {
      ready:beach.ready,
      options:{style:'reef',lighting,shoreline:surf.shoreline,transmission:allowTransmission,volumetricSky:!environment},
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
  const coast=createScenery(scene,id,{seabed:transmission,rain,shoaling,high,detailed:!!environment})
  const pilot=createPilot(route,coast.rocks,coast.marks)
  return {
    pilot,ready:coast.ready,launch:coast.boat,
    options:{style:id,lighting:environment?{environment}:undefined,shoaling:coast.shoaling,windRipples:true,foamHistory:id==='reef',rocks:coast.rocks,transmission,volumetricSky:true,rain},
    boat:t=>pilot.pose??route(t),
    update(renderer,t){rain?.update(renderer,t);coast.update(t,pilot.pose)},
    cameraFloor:coast.cameraFloor,
    dispose(){rain?.dispose();coast.dispose()},
  }
}

export function createOceanStudy(scene:Scene,id:Parameters<typeof createStudy>[1],transmission:boolean,reflections:boolean,setup:StudySetup):Runtime{
  const {spacing,water={},highQuality=true}=setup
  const sunset=id==='sunset'
  const sky=panorama(sunset?'dusk':'day',new Vector3(...(sunset?SUN.sunset:SUN.reef)),
    sunset?[1.09,.48,.295]:[.92,1,1.06],highQuality&&(sunset||id==='reef'))
  const study=createStudy(scene,id,transmission,setup.shoaling,water.meshDensity===2,highQuality,sky?.environment)
  const ocean=createOcean(scene,{size:highQuality?257:spacing===undefined?193:129,...study.options,...water,reflections})
  sky?.install(ocean.sky.material)
  const bow=highQuality&&study.launch&&!study.options.shoaling?bowSheet(scene,ocean,study.launch,'launch',study.options.style!):null
  let underWay=false
  const slams=id==='storm'?createRockSpray(scene,ocean.simulation.distance,{style:'storm'}):undefined
  return {
    ready:Promise.all([study.ready,sky?.ready]).then(()=>{}),
    shoaling:!!study.options.shoaling,
    waterSettings:{meshDensity:water.meshDensity??4,reflectionScale:reflections?water.reflectionScale??.5:undefined},
    ocean,rain:study.options.rain,pilot:study.pilot,
    get time(){return ocean.time},
    boat:()=>study.boat(ocean.time),
    step(renderer,dt,wake,flow){
      underWay=wake
      study.pilot?.step(renderer,Math.min(dt,.05))
      const boat=study.boat(ocean.time+Math.min(dt,.05))
      study.drive?.(ocean.simulation,flow)
      ocean.step(renderer,dt,{boat:wake?boat:null})
    },
    update(renderer,offset,spray,foam,flow){
      // Contact shading follows the visible hull even before the first
      // simulation step, on a paused frame, or with wakes disabled.
      const boat=study.boat(ocean.time)
      const pose=study.pilot?.pose
      // Only the optical contact mask needs a nonzero direction at rest.
      if(pose)ocean.hulls[0].value.set(pose.x,pose.z,Math.sin(pose.heading),Math.cos(pose.heading))
      else if(boat)ocean.hulls[0].value.set(boat.x,boat.z,boat.vx,boat.vz)
      sky?.update(ocean.time)
      study.update(renderer,ocean.time+offset,spray,foam,ocean.time,flow)
      ocean.update(renderer,ocean.time,{spray,foam})
      bow?.update(ocean.time,boat??undefined,underWay,spray)
      slams?.update(renderer,ocean.time,{enabled:spray})
    },
    cameraFloor:study.cameraFloor,
    elevation:ocean.elevation,
    splash(x,z,strength){
      if(study.options.rocks?.some(r=>Math.hypot(r.x-x,r.z-z)<r.radius))return
      ocean.splash(x,z,strength)
    },
    grid:ocean.simulation.size,
    transmission:!!study.options.transmission,reflections,
    dispose(){sky?.dispose();bow?.dispose();slams?.dispose();study.dispose();ocean.dispose()},
  }
}
