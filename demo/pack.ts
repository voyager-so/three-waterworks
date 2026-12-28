import type { Node, Scene } from 'three/webgpu'
import {createContactMap,createOcean} from '../src'
import {createFjord} from './fjord'
import {createFloes} from './floes'
import type {Runtime} from './runtime'

export function createPack(scene:Scene,reflections:boolean,high=true):Runtime{
  const fjord=createFjord(scene,true)
  const floes=createFloes(scene)
  const ocean=createOcean(scene,{lighting:'polar',swellScale:.57,reflections,
    size:high?257:193,meshDensity:high?4:reflections?3:2})
  const contacts=createContactMap()
  const material=ocean.mesh.material
  material.colorNode=contacts.shade(material.colorNode as Node<'vec3'>,{direction:[-.69,-.66]})
  let dirty=true
  // Large fractures launch droplets, gentle bumps only enter the wave field.
  function disturb(x:number,z:number,strength:number){
    if(strength<.45)ocean.simulation.splash(x,z,strength)
    else ocean.splash(x,z,strength)
  }
  return {
    ocean,boat:()=>null,get time(){return ocean.time},
    step(renderer,dt){
      ocean.step(renderer,dt)
      floes.step(dt,ocean.elevation,disturb)
      if(dt>0)dirty=true
    },
    update(renderer,_offset,spray,foam){
      if(dirty){
        contacts.clear()
        floes.forEachOutline(contacts.stamp)
        contacts.upload()
        dirty=false
      }
      fjord.update(ocean.time,spray)
      ocean.update(renderer,ocean.time,{spray,foam})
    },
    cameraFloor(x,z){return Math.max(fjord.cameraFloor(x,z),floes.cameraFloor(x,z))},
    elevation:ocean.elevation,
    pickSolid(ray,hit){
      return floes.pickSolid(ray,hit)&&hit.y>=ocean.elevation(hit.x,hit.z)
    },
    splash(x,z,strength){
      floes.impact(x,z,strength)
      ocean.splash(x,z,strength)
    },
    grid:ocean.simulation.size,transmission:false,reflections,
    dispose(){ocean.dispose();contacts.dispose();floes.dispose();fjord.dispose()},
  }
}
