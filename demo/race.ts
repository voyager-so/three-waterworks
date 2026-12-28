import { vec3 } from 'three/tsl'
import { SUN } from '../src/waves'
import type { Scene } from 'three/webgpu'
import { createHullContact, createOcean } from '../src'
import { createPilot } from './pilot'
import { skerries, sprintMarks } from './regatta-course'
import { createRegatta } from './regatta'
import type { Runtime } from './runtime'

/** Three crossing wake tracks share one field, clock and droplet ring. */
export function createRace(scene:Scene,reflections:boolean,explore=false,contactEnabled=true,high=true):Runtime{
  // Solo run in explore mode. The scripted fleet cannot yield to a driver.
  const contact=contactEnabled?createHullContact({capacity:3}):undefined
  const race=createRegatta(scene,explore,contact)
  const pilot=explore?createPilot(t=>{
    const {x,z,vx,vz}=race.boats(t)[2]
    const k=6/Math.hypot(vx,vz)
    return {x,z,vx:vx*k,vz:vz*k}
  },[],[...skerries,...sprintMarks.map(m=>({...m,radius:.44}))],115,12):undefined
  pilot?.engage(0)
  const ocean=createOcean(scene,{
    moving:explore,style:'sunset',swellScale:.64,reflections,foamHistory:true,
    hullDrainage:contactEnabled,size:high?385:reflections?257:193,meshDensity:high?4:reflections?3:2,sprayCapacity:32768,hullCapacity:explore?1:3,
  })
  contact?.apply(ocean.mesh.material,{sun:vec3(...SUN.sunset)})
  return {
    ocean,pilot,boat:()=>pilot?.pose??race.boats(ocean.time)[2],get time(){return ocean.time},
    step(renderer,dt,wake){
      pilot?.step(renderer,dt)
      const pose=pilot?.pose
      if(pose)ocean.simulation.follow(renderer,pose.x,pose.z)
      ocean.step(renderer,dt,{boat:wake?pose??race.boats(ocean.time+Math.min(dt,.05)):null})
    },
    update(renderer,_offset,spray,foam){
      const t=ocean.time
      const pose=pilot?.pose
      race.update(t,ocean.elevation,pose)
      // Keep the optical shadows even when wake forcing is switched off.
      if(pose)ocean.hulls[0].value.set(pose.x,pose.z,Math.sin(pose.heading),Math.cos(pose.heading))
      else race.boats(t).forEach(({x,z,vx,vz},i)=>ocean.hulls[i].value.set(x,z,vx,vz))
      contact?.update(t,ocean.elevation,spray?ocean.drip:undefined)
      ocean.update(renderer,ocean.time,{spray,foam})
    },
    cameraFloor:race.cameraFloor,elevation:ocean.elevation,splash:ocean.splash,
    grid:ocean.simulation.size,transmission:false,reflections,
    dispose(){contact?.dispose();ocean.dispose();race.dispose()},
  }
}
