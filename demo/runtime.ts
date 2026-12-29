import {assemble} from './load-runtime'
import {createStormRun} from './storm-run'
import type {Shore} from './explore/walk'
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
import { createBath } from './bath'
import type { Pilot } from './pilot'
import type { Vector3, DataTexture, Scene, PerspectiveCamera, WebGPURenderer, Raycaster } from 'three/webgpu'
import type { createOcean, BoatState, Rain, SkyStyle } from '../src'
import { createOceanStudy, type StudyID } from './studies'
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
  preview?:Promise<void>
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

// Manual captures and CPU tests also need synchronous scene changes.
export const constructors={
  createStormRun,createFlats,createBay,createGalleon,createCargo,
  createSailTrial,createNight,createFlume,createFord,createBeacon,
  createFlood,createAirlift,createBallast,createCove,createTank,
  createRace,createPack,createPort,createBath,createDive,
  createOffshore,createReach,createOceanStudy,
}

export function createRuntime(scene:Scene,id:StudyID,transmission:boolean,reflections:boolean,setup:StudySetup={}){
  return assemble(constructors,scene,id,transmission,reflections,setup)
}
