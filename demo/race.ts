import {sprayField,sprayRing} from './spray-field'
import {panorama} from './panorama'
import {bowSheet} from './bow-sheet'
import { vec3,wgslFn } from 'three/tsl'
import {createLocalSampler} from '../src/spectral/local'
import {plating,bowLoad} from './plating'
import {raceColor,raceContact,raceStations} from './regatta-hulls'
import { SUN,sampleWaves,swellWGSL } from '../src/waves'
import {Color,Vector3,type Node,type Scene} from 'three/webgpu'
import { createHullContact, createOcean } from '../src'
import { createPilot } from './pilot'
import { skerries, sprintMarks } from './regatta-course'
import { createRegatta } from './regatta'
import type { Runtime } from './runtime'

const swell=wgslFn(`fn sprintWater(p:vec2f,t:f32)->f32{
  var swell=vec3f(0.);
  ${swellWGSL('sunset')}
  return .64*swell.x;
}`)

/** Three crossing wake tracks share one field, clock and droplet ring. */
export function createRace(scene:Scene,reflections:boolean,explore=false,contactEnabled=true,high=true):Runtime{
  // Solo run in explore mode. The scripted fleet cannot yield to a driver.
  const contact=contactEnabled?createHullContact({capacity:3}):undefined
  const race=createRegatta(scene,explore,contact,high)
  const pilot=explore?createPilot(t=>{
    const {x,z,vx,vz}=race.boats(t)[2]
    const k=6/Math.hypot(vx,vz)
    return {x,z,vx:vx*k,vz:vz*k}
  },[],[...skerries,...sprintMarks.map(m=>({...m,radius:.44}))],115,12):undefined
  pilot?.engage(0)
  const sky=panorama('evening',new Vector3(...SUN.sunset),[1.37,.884,.592],high)
  const ocean=createOcean(scene,{
    lighting:sky?{environment:sky.environment,
      sun:{direction:new Vector3(...SUN.sunset),color:new Color(1.84,1.09,.56)},
      deepColor:new Color(.003,.046,.085),shallowColor:new Color(.006,.128,.138),
      scattering:new Color(.014,.31,.34)}:undefined,
    moving:explore,style:'sunset',swellScale:.64,reflections,foamHistory:true,
    hullSpray:false,hullDrainage:contactEnabled&&!high,size:high?385:reflections?257:193,meshDensity:high?4:reflections?3:2,sprayCapacity:32768,hullCapacity:explore?1:3,
  })
  sky?.install(ocean.sky.material)
  const local=createLocalSampler(ocean.simulation)
  const film=high&&contact?plating(race.racers,raceStations,raceContact,(p,t)=>
    (swell(p,t) as Node<'float'>).add(local(p).x)):null
  if(film)race.paint.colorNode=film.paint(raceColor(race.time,film.level))
  const field=sprayField(scene,vec3(...SUN.sunset),vec3(.87,.57,.34),high)
  const ring=sprayRing(field,ocean.spray,vec3(0))
  const bows=race.racers.map((root,i)=>bowSheet(scene,ocean,root,'sprint','sunset',[7,23,51][i],field))
  let underWay=false
  contact?.apply(ocean.mesh.material,{sun:vec3(...SUN.sunset)})
  return {
    ready:sky?.ready,ocean,pilot,boat:()=>pilot?.pose??race.boats(ocean.time)[2],get time(){return ocean.time},
    step(renderer,dt,wake){
      underWay=wake
      pilot?.step(renderer,dt)
      const pose=pilot?.pose
      if(pose)ocean.simulation.follow(renderer,pose.x,pose.z)
      const t=ocean.time+Math.min(dt,.05)
      const fleet=pose?[pose]:race.boats(t)
      const height=(x:number,z:number)=>.64*sampleWaves(x,z,t,'sunset')
      if(wake||contact)race.update(t,height,pose)
      const boats=film&&wake?fleet.map((b,i)=>({...b,bowLoad:bowLoad(race.racers[i],height,.63,.96,-.116,.14)})):fleet
      ocean.step(renderer,dt,{boat:wake?boats:null})
      // A seek can advance many ticks between draws. Preserve the actual
      // curved launch track, including the turn rate at the transom.
      if(wake||contact){
        if(wake)bows.forEach((bow,i)=>bow.record(t,fleet[i]))
        film?.step(renderer,t)
        contact?.update(t,film?undefined:ocean.elevation,ocean.spray.visible?ocean.drip:undefined)
      }
    },
    update(renderer,_offset,spray,foam){
      const t=ocean.time
      const pose=pilot?.pose
      sky?.update(t)
      race.update(t,ocean.elevation,pose)
      // Keep the optical shadows even when wake forcing is switched off.
      if(pose)ocean.hulls[0].value.set(pose.x,pose.z,Math.sin(pose.heading),Math.cos(pose.heading))
      else race.boats(t).forEach(({x,z,vx,vz},i)=>ocean.hulls[i].value.set(x,z,vx,vz))
      const fleet=pose?[pose]:race.boats(t)
      bows.forEach((bow,i)=>bow.update(t,fleet[i],underWay,spray))
      if(t===0){contact?.update(t,film?undefined:ocean.elevation);film?.step(renderer,0)}
      ocean.update(renderer,ocean.time,{spray,foam})
      ring(ocean.time,spray)
    },
    cameraFloor:race.cameraFloor,elevation:ocean.elevation,splash:ocean.splash,
    grid:ocean.simulation.size,transmission:false,reflections,
    dispose(){sky?.dispose();for(const bow of bows)bow.dispose();field.dispose();film?.dispose();contact?.dispose();ocean.dispose();race.dispose()},
  }
}
