import type {Scene} from 'three/webgpu'
import type {StudyID} from './catalog'
import type {constructors,Runtime,StudySetup} from './runtime'

export type Builders=Partial<typeof constructors>
export async function loadRuntime(id:StudyID,high:boolean):Promise<Builders>{
  if(id==='storm'&&high)return import('./storm-run')
  if(id==='flats')return import('./flats')
  if(id==='coast')return import('./bay')
  if(id==='galleon')return import('./galleon')
  if(id==='cargo')return import('./cargo')
  if(id==='sail')return import('./racing-sail')
  if(id==='night')return import('./night')
  if(id==='flume')return import('./flume')
  if(id==='ford')return import('./ford')
  if(id==='beacon')return import('./beacon')
  if(id==='flood')return import('./flood')
  if(id==='airlift')return import('./airlift')
  if(id==='ballast')return import('./ballast')
  if(id==='tide')return import('./tidal')
  if(id==='tank')return import('./tank')
  if(id==='race')return import('./race')
  if(id==='ice')return import('./pack')
  if(id==='port')return import('./port')
  if(id==='bath')return import('./bath')
  if(id==='dive')return import('./dive')
  if(id==='rescue'||id==='passage'||id==='offshore')return import('./offshore')
  if(id==='river')return import('./river')
  return import('./studies')
}

/** Each study owns exactly one clock and simulation. Rendering and benchmark
 * frame stepping use the same boundary conditions, regardless of UI cadence. */
export function assemble(f:Builders,scene:Scene,id:StudyID,transmission:boolean,reflections:boolean,setup:StudySetup={}):Runtime {
  const {spacing,flow=1,layout,anisotropy=false,bounce=false,water={},highQuality=true}=setup
  const medium=!highQuality&&spacing===undefined
  if(id==='galleon')return f.createGalleon!(scene,highQuality)
  if(id==='flats')return f.createFlats!(scene,spacing!==undefined,highQuality)
  if(id==='cargo')return f.createCargo!(scene,reflections,highQuality,setup.hullContact??true,transmission)
  if(id==='coast')return f.createBay!(scene,spacing!==undefined,setup.explore,!highQuality)
  if(id==='sail')return f.createSailTrial!(scene,reflections,setup.explore,setup.hullContact,highQuality,highQuality&&transmission)
  if(id==='night')return f.createNight!(scene,reflections,setup.explore,highQuality)
  if(id==='flume')return f.createFlume!(scene,layout,spacing,anisotropy)
  if(id==='ford')return f.createFord!(scene,transmission,reflections,highQuality,medium)
  if(id==='beacon')return f.createBeacon!(scene,transmission,reflections,flow,highQuality)
  if(id==='flood')return f.createFlood!(scene,transmission,reflections,highQuality,medium)
  if(id==='storm'&&highQuality&&spacing===undefined)return f.createStormRun!(scene,reflections,water)
  if(id==='airlift')return f.createAirlift!(scene,reflections,highQuality)
  if(id==='ballast')return f.createBallast!(scene,spacing)
  if(id==='tide')return f.createCove!(scene,transmission,reflections,highQuality,medium)
  if(id==='passage')return f.createOffshore!(scene,true,reflections,true,water,false,true,highQuality)
  if(id==='tank')return f.createTank!(scene,spacing,anisotropy,bounce,flow)
  if(id==='race')return f.createRace!(scene,reflections,setup.explore,setup.hullContact,highQuality)
  if(id==='ice')return f.createPack!(scene,reflections,highQuality,transmission)
  if(id==='port')return f.createPort!(scene,reflections,highQuality)
  if(id==='bath')return f.createBath!(scene,reflections)
  if(id==='dive')return f.createDive!(scene,transmission,reflections)
  if(id==='offshore'||id==='rescue')return f.createOffshore!(scene,id==='rescue',reflections,false,water,setup.explore,setup.hullContact,highQuality)
  if(id==='river')return f.createReach!(scene,transmission,reflections,highQuality,medium)
  return f.createOceanStudy!(scene,id,transmission,reflections,setup)
}
