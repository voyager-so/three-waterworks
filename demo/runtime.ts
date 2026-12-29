import {createStormRun} from './storm-run'
import {panorama} from './panorama'
import {bowSheet} from './bow-sheet'
import type {Shore} from './explore/walk'
import {SUN} from '../src/waves'
import {createFlats} from './flats'
import {createBay} from './bay'
import {createGalleon} from './galleon'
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
import { Vector3, type DataTexture, type Scene, type PerspectiveCamera, type WebGPURenderer, type Raycaster } from 'three/webgpu'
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
  readonly sunDepth?:DataTexture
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
  boat():(BoatState & {heave?:number})|null
  step(renderer:WebGPURenderer,dt:number,wake:boolean,flow:number,camera:PerspectiveCamera):void
  update(renderer:WebGPURenderer,phaseOffset:number,spray:boolean,foam:number,flow:number):void
  weather?(renderer:WebGPURenderer,style:SkyStyle):void
  placeCamera?(camera:PerspectiveCamera,mode:string,orbit:PerspectiveCamera,framing:number):void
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
  if(id==='galleon')return createGalleon(scene,highQuality)
  if(id==='flats')return createFlats(scene,spacing!==undefined,highQuality)
  if(id==='cargo')return createCargo(scene,reflections,highQuality,setup.hullContact??true,transmission)
  if(id==='coast')return createBay(scene,spacing!==undefined,setup.explore,!highQuality)
  if(id==='sail')return createSailTrial(scene,reflections,setup.explore,setup.hullContact,highQuality,highQuality&&transmission)
  if(id==='night')return createNight(scene,reflections,setup.explore,highQuality)
  if(id==='flume')return createFlume(scene,layout,spacing,anisotropy)
  if(id==='ford')return createFord(scene,transmission,reflections,highQuality)
  if(id==='beacon')return createBeacon(scene,transmission,reflections,flow,highQuality)
  if(id==='flood')return createFlood(scene,transmission,reflections,highQuality)
  if(id==='storm'&&highQuality&&spacing===undefined)return createStormRun(scene,reflections,water)
  if(id==='airlift')return createAirlift(scene,reflections,highQuality)
  if(id==='ballast')return createBallast(scene,spacing)
  if(id==='tide')return createCove(scene,transmission,reflections,highQuality)
  if(id==='passage')return createOffshore(scene,true,reflections,true,water,false,true,highQuality)
  if(id==='tank')return createTank(scene,spacing,anisotropy,bounce,flow)
  if(id==='race')return createRace(scene,reflections,setup.explore,setup.hullContact,highQuality)
  if(id==='ice')return createPack(scene,reflections,highQuality,transmission)
  if(id==='port')return createPort(scene,reflections,highQuality)
  if(id==='bath')return createBath(scene,reflections)
  if(id==='dive')return createDive(scene,transmission,reflections)
  if(id==='offshore'||id==='rescue')return createOffshore(scene,id==='rescue',reflections,false,water,setup.explore,setup.hullContact,highQuality)
  if(id==='river')return createReach(scene,transmission,reflections,highQuality)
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
