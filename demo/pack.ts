import {Vector3,type Node,type Scene} from 'three/webgpu'
import {uniform} from 'three/tsl'
import {createContactMap,createOcean} from '../src'
import {calving,impactTime,surgeHeight} from './calving'
import {createFjord} from './fjord'
import {iceWater} from './floe-mesh'
import {createFloes} from './floes'
import {panorama} from './panorama'
import type {Runtime} from './runtime'

export function createPack(scene:Scene,reflections:boolean,high=true,transmission=true):Runtime{
  const fjord=createFjord(scene,true,high)
  const floes=createFloes(scene,high)
  const sky=panorama('dusk',new Vector3(-.69,.27,-.66),[.66,.85,1.1],high)
  const through=high&&transmission
  const ocean=createOcean(scene,{lighting:'polar',swellScale:.68,reflections,windRipples:high,
    size:high?257:193,meshDensity:high?4:reflections?3:2})
  sky?.install(ocean.sky.material)
  const contacts=createContactMap({size:high?512:256})
  const material=ocean.mesh.material
  material.colorNode=contacts.shade(material.colorNode as Node<'vec3'>,{direction:[-.69,-.66]})
  const time=uniform(0)
  if(through)material.colorNode=iceWater(material.colorNode as Node<'vec3'>,ocean.opticalNormal,contacts.map,time)
  const fall=fjord.block?calving(scene,fjord.block.material,material):null
  const elevation=(x:number,z:number)=>ocean.elevation(x,z)+(fall?surgeHeight(x,z,ocean.time-impactTime):0)
  let dirty=true
  // Large fractures launch droplets, gentle bumps only enter the wave field.
  function disturb(x:number,z:number,strength:number){
    if(strength<.45)ocean.simulation.splash(x,z,strength)
    else ocean.splash(x,z,strength)
  }
  return {
    ocean,ready:sky?.ready,boat:()=>null,get time(){return ocean.time},
    step(renderer,dt){
      ocean.step(renderer,dt)
      floes.step(dt,elevation,disturb)
      if(dt>0)dirty=true
    },
    update(renderer,_offset,spray,foam){
      if(dirty){
        contacts.clear()
        floes.forEachOutline(contacts.stamp)
        contacts.upload()
        dirty=false
      }
      time.value=ocean.time
      fall?.update(ocean.time,spray)
      sky?.update(ocean.time)
      fjord.update(ocean.time,spray)
      ocean.update(renderer,ocean.time,{spray,foam})
    },
    cameraFloor(x,z){return Math.max(fjord.cameraFloor(x,z),floes.cameraFloor(x,z))},
    elevation,
    pickSolid(ray,hit){
      return floes.pickSolid(ray,hit)&&hit.y>=elevation(hit.x,hit.z)
    },
    splash(x,z,strength){
      floes.impact(x,z,strength)
      ocean.splash(x,z,strength)
    },
    grid:ocean.simulation.size,transmission:through,reflections,
    dispose(){fall?.dispose();sky?.dispose();ocean.dispose();contacts.dispose();floes.dispose();fjord.dispose()},
  }
}
