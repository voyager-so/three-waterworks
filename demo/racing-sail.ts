import {panorama} from './panorama'
import {bowSheet} from './bow-sheet'
import {boatShadow} from './boat-shadow'
import {sailBed} from './sail-bed'
import {saltPaint} from './vessel-paint'
import {vesselWake} from './vessel-wake'
import {createCoastalSpray} from './coastal-spray'
import {createSloopCrew} from './sloop-crew'
import {sloopLines} from './sloop-hull'
import {sailShadow} from './sail-shadow'
import {hullProfile} from './hull-profile'
import {Color,Vector3,type Node,type Scene} from 'three/webgpu'
import {clearanceMap} from './assets-camera'
import {createHullContact,createOcean,sampleWaves} from '../src'
import {createSloop} from './sloop'
import {createSailing} from './sailing'
import {createRiviera} from './riviera'
import type {Runtime} from './runtime'

export function createSailTrial(scene:Scene,reflections:boolean,explore=false,contactEnabled=true,high=true,transmission=high):Runtime{
  const venue=createRiviera(scene,explore,high)
  const land=explore?clearanceMap(venue.geometry,1.3,112):undefined
  const rig=createSloop(scene,high)
  saltPaint(rig.paint,.26)
  const crew=createSloopCrew(rig.root,high)
  // The moving mesh keeps all buoyancy stations in the untapered swell.
  const swellScale=1.21
  const hull=createSailing((x,z,t)=>sampleWaves(x,z,t,'reef')*swellScale,
    explore?{x:-3,z:-5}:undefined,explore?venue.rocks:undefined)
  const direction=new Vector3(-.6,.42,-.48)
  const sky=panorama('day',direction,[.73,1.06,1.16],high)
  const ocean=createOcean(scene,{moving:explore,reflectionScale:.3125,
    lighting:{environment:sky?.environment,sun:{direction,intensity:1.55},deepColor:sky?new Color(.001,.082,.14):new Color(.005,.042,.055),shallowColor:sky?new Color(.005,.198,.196):new Color(.015,.078,.067),
      scattering:sky?new Color(.013,.54,.46):new Color(.032,.21,.23),absorption:new Color(.36,.19,.224)},swellScale,
    size:high?385:257,meshDensity:high?4:reflections?3:2,pressureHull:sloopLines,reflections,windRipples:true,hullSpray:false,hullDrainage:contactEnabled})
  sky?.install(ocean.sky.material)
  const updateShadow=sailShadow(rig,ocean,direction)
  const bed=transmission&&typeof document!=='undefined'?sailBed(ocean.mesh.material,swellScale,rig.root,reflections,ocean.opticalNormal):null
  const contact=contactEnabled?createHullContact({capacity:1}):undefined
  const waterline=contact?.add(rig.root,hullProfile(sloopLines.map(r=>r[0].z),
    sloopLines.map(r=>r.slice(0,6).map(p=>[p.x,p.y]))))
  if(contact&&waterline){
    contact.apply(ocean.mesh.material)
    rig.paint.colorNode=contact.paint(rig.paint.colorNode as Node<'vec3'>,waterline.id)
  }
  const wash=vesselWake(ocean.mesh.material,ocean.simulation,1,ocean.foam)
  const bow=high?bowSheet(scene,ocean,rig.root,'sloop','reef'):null
  const shade=high?boatShadow(rig.root,direction):null
  const coast=createCoastalSpray(scene,venue.geometry,ocean)
  let carry=0,previous=-1,underWay=false
  function align(){
    if(previous===hull.time)return
    rig.root.position.copy(hull.origin)
    rig.root.rotation.copy(hull.rotation)
    rig.trim(hull.sail.angle,hull.sail.fill,hull.time)
    crew.pose(hull.time,hull.sail.angle,hull.rotation.z)
    updateShadow()
    previous=hull.time
  }
  align()
  return {
    ready:sky?.ready,ocean,pilot:hull.pilot,get time(){return hull.time},
    boat:()=>hull.motion,heading:()=>hull.motion.heading,focus:()=>hull.origin,
    readings(){
      const heel=Math.abs(hull.rotation.z*180/Math.PI)
      return 'Heel '+heel.toFixed(1)+'°   ·   Wind '+hull.sail.wind.toFixed(1)+' m/s   ·   '+(hull.stats.displacement*1.025).toFixed(2)+' t displaced'
    },
    step(renderer,dt,wake,wind){
      underWay=wake
      carry+=Math.min(dt,.05)*60
      while(carry>=1-1e-9){
        carry--
        const t=hull.time
        const gust=1+.094*Math.sin(1.1*t)+.052*Math.sin(t*2.53+.7)
        hull.tick(undefined,wind*8*gust)
        if(explore)ocean.simulation.follow(renderer,hull.motion.x,hull.motion.z)
        ocean.simulation.setPressureHull(wake?hull.matrix:null,{elevation:hull.elevation})
        wash.update(hull.time,hull.motion,wake?hull.motion.speed:0)
        ocean.step(renderer,1/60,{boat:wake?hull.motion:null})
      }
    },
    update(renderer,_offset,spray,foam){
      align()
      sky?.update(hull.time)
      bow?.update(hull.time,hull.motion,underWay,spray)
      shade?.update(renderer)
      waterline?.motion({x:hull.motion.vx,z:hull.motion.vz})
      contact?.update(hull.time,ocean.elevation,spray?ocean.drip:undefined)
      ocean.update(renderer,ocean.time,{spray,foam})
      coast.update(hull.time,hull.sail.wind,spray)
    },
    render(renderer,camera){
      bed?.render(renderer,camera,hull.time)
      renderer.render(scene,camera)
    },
    cameraFloor:(x,z)=>Math.max(.55,land?.(x,z)??0),elevation:ocean.elevation,splash:ocean.splash,
    grid:ocean.simulation.size,transmission,reflections,
    dispose(){sky?.dispose();bow?.dispose();shade?.dispose();bed?.dispose();wash.dispose();contact?.dispose();coast.dispose();crew.dispose();rig.dispose();venue.dispose();ocean.dispose()},
  }
}
