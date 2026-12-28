import type {Shore} from './explore/walk'
import {createFlats} from './flats'
import {createBay} from './bay'
import {createCargo} from './cargo'
import type {OceanSettings} from './ocean-settings'
import {createSailTrial} from './racing-sail'
import {createNight} from './night'
import {createFlume} from './flume'
import type {FlumeLayout} from './flume-plan'
import {createFord} from './ford'
import {createBeacon} from './beacon'
import { createFlood } from './flood'
import { createAirlift } from './airlift'
import { createBallast } from './ballast'
import { createCove } from './tidal'
import { createTank } from './tank'
import type { Grab } from './tank-controls'
import {createRace} from './race'
import {createPack} from './pack'
import {createPort} from './port'
import {createRockSpray} from '../src/rock-spray'
import { createBath } from './bath'
import type { Pilot } from './pilot'
import type { Scene, PerspectiveCamera, WebGPURenderer, Raycaster, Vector3 } from 'three/webgpu'
import { createOcean, type BoatState, type Rain, type SkyStyle } from '../src'
import { createStudy, type StudyID } from './studies'
import { createDive } from './dive'
import { createOffshore } from './offshore'
import { createReach } from './river'

type Ocean=ReturnType<typeof createOcean>

export interface StudySetup {
  explore?:boolean
  spacing?:number
  flow?:number
  layout?:FlumeLayout
  anisotropy?:boolean
  bounce?:boolean|'gpu'
  shoaling?:boolean
  water?:OceanSettings
  hullContact?:boolean
  highQuality?:boolean
}

export interface Runtime {
  ready?:Promise<void>
  shore?:Shore
  sampleWater?(renderer:WebGPURenderer,x:number,z:number):Promise<number|undefined>
  shoaling?:boolean
  waterSettings?:OceanSettings
  grab?:Grab
  bounce?:{
    mode:'cpu'|'gpu'
    launch(power:number):void
    sphere?():{x:number,y:number,z:number,radius:number}
    sync?():Promise<void>
  }
  ocean?:Ocean
  rain?:Rain
  pilot?:Pick<Pilot,'input'|'pose'|'engage'>
  driving?:boolean
  readonly time:number
  focus?():Vector3
  readings?():string
  heading?():number
  boat():BoatState|null
  step(renderer:WebGPURenderer,dt:number,wake:boolean,flow:number,camera:PerspectiveCamera):void
  update(renderer:WebGPURenderer,phaseOffset:number,spray:boolean,foam:number,flow:number):void
  weather?(renderer:WebGPURenderer,style:SkyStyle):void
  viewMode?(mode:string):void
  render?(renderer:WebGPURenderer,camera:PerspectiveCamera):void
  renderSpheres?(renderer:WebGPURenderer,camera:PerspectiveCamera):void
  prepare?(renderer:WebGPURenderer,camera:PerspectiveCamera,enabled:boolean):void
  cameraFloor(x:number,z:number,sightLine?:boolean):number
  elevation(x:number,z:number):number
  pickSolid?(ray:Raycaster,hit:Vector3):boolean
  splash(x:number,z:number,strength:number):void
  grid:number|[number,number]
  transmission:boolean
  reflections:boolean
  dispose():void
}

/** Each study owns exactly one clock and simulation. Rendering and benchmark
 * frame stepping use the same boundary conditions, regardless of UI cadence. */
export function createRuntime(scene:Scene,id:StudyID,transmission:boolean,reflections:boolean,setup:StudySetup={}):Runtime {
  const {spacing,flow=1,layout,anisotropy=false,bounce=false,water={},highQuality=true}=setup
  if(id==='flats')return createFlats(scene,spacing!==undefined)
  if(id==='cargo')return createCargo(scene,reflections,highQuality,setup.hullContact??true,transmission)
  if(id==='coast')return createBay(scene,spacing!==undefined,setup.explore,!highQuality)
  if(id==='sail')return createSailTrial(scene,reflections,setup.explore,setup.hullContact,highQuality,highQuality&&transmission)
  if(id==='night')return createNight(scene,reflections,setup.explore,highQuality)
  if(id==='flume')return createFlume(scene,layout,spacing,anisotropy)
  if(id==='ford')return createFord(scene,transmission,reflections)
  if(id==='beacon')return createBeacon(scene,transmission,reflections,flow)
  if(id==='flood')return createFlood(scene,transmission,reflections)
  if(id==='airlift')return createAirlift(scene,reflections,highQuality)
  if(id==='ballast')return createBallast(scene,spacing)
  if(id==='tide')return createCove(scene,transmission,reflections,highQuality)
  if(id==='passage')return createOffshore(scene,true,reflections,true,water)
  if(id==='tank')return createTank(scene,spacing,anisotropy,bounce,flow)
  if(id==='race')return createRace(scene,reflections,setup.explore,setup.hullContact,highQuality)
  if(id==='ice')return createPack(scene,reflections,highQuality)
  if(id==='port')return createPort(scene,reflections)
  if(id==='bath')return createBath(scene,reflections)
  if(id==='dive')return createDive(scene,transmission,reflections)
  if(id==='offshore'||id==='rescue')return createOffshore(scene,id==='rescue',reflections,false,water,setup.explore,setup.hullContact)
  if(id==='river')return createReach(scene,transmission,reflections)
  const study=createStudy(scene,id,transmission,setup.shoaling,water.meshDensity===2)
  const ocean=createOcean(scene,{size:highQuality?257:spacing===undefined?193:129,...study.options,...water,reflections})
  const slams=id==='storm'?createRockSpray(scene,ocean.simulation.distance,{style:'storm'}):undefined
  return {
    shoaling:!!study.options.shoaling,
    waterSettings:{meshDensity:water.meshDensity??4,reflectionScale:reflections?water.reflectionScale??.5:undefined},
    ocean,rain:study.options.rain,pilot:study.pilot,
    get time(){return ocean.time},
    boat:()=>study.boat(ocean.time),
    step(renderer,dt,wake,flow){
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
      study.update(renderer,ocean.time+offset,spray,foam,ocean.time,flow)
      ocean.update(renderer,ocean.time,{spray,foam})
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
    dispose(){slams?.dispose();study.dispose();ocean.dispose()},
  }
}
