import {createCoastalSpray} from './coastal-spray'
import {createSloopCrew} from './sloop-crew'
import {sloopLines} from './sloop-hull'
import {sailShadow} from './sail-shadow'
import {Color,type Scene} from 'three/webgpu'
import {clearanceMap} from './assets-camera'
import {createOcean,sampleWaves} from '../src'
import {createSloop} from './sloop'
import {createSailing} from './sailing'
import {createRiviera} from './riviera'
import type {Runtime} from './runtime'

export function createSailTrial(scene:Scene,reflections:boolean,explore=false):Runtime{
  const venue=createRiviera(scene,explore)
  const land=explore?clearanceMap(venue.geometry,1.3,112):undefined
  const rig=createSloop(scene)
  const crew=createSloopCrew(rig.root)
  // The moving mesh keeps all buoyancy stations in the untapered swell.
  const swellScale=.87
  const hull=createSailing((x,z,t)=>sampleWaves(x,z,t,'reef')*swellScale,
    explore?{x:-3,z:-5}:undefined,explore?venue.rocks:undefined)
  const ocean=createOcean(scene,{moving:explore,lighting:explore?{deepColor:new Color(.005,.115,.153)}:'reef',swellScale,foamHistory:true,
    size:385,pressureHull:sloopLines,reflections,windRipples:true,hullSpray:false})
  const updateShadow=sailShadow(rig,ocean)
  const coast=createCoastalSpray(scene,venue.geometry,ocean)
  let carry=0,previous=-1
  function align(){
    if(previous===hull.time)return
    rig.root.position.copy(hull.origin)
    rig.root.rotation.copy(hull.rotation)
    rig.trim(hull.sail.angle,hull.sail.fill)
    crew.pose(hull.time,hull.sail.angle,hull.rotation.z)
    updateShadow()
    previous=hull.time
  }
  align()
  return {
    ocean,pilot:hull.pilot,get time(){return hull.time},
    boat:()=>hull.motion,heading:()=>hull.motion.heading,focus:()=>hull.origin,
    readings(){
      const heel=Math.abs(hull.rotation.z*180/Math.PI)
      return 'Heel '+heel.toFixed(1)+'°   ·   Wind '+hull.sail.wind.toFixed(1)+' m/s   ·   '+(hull.stats.displacement*1.025).toFixed(2)+' t displaced'
    },
    step(renderer,dt,wake,wind){
      carry+=Math.min(dt,.05)*60
      while(carry>=1-1e-9){
        carry--
        const t=hull.time
        const gust=1+.094*Math.sin(1.1*t)+.052*Math.sin(t*2.53+.7)
        hull.tick(undefined,wind*8*gust)
        if(explore)ocean.simulation.follow(renderer,hull.motion.x,hull.motion.z)
        ocean.simulation.setPressureHull(wake?hull.matrix:null,{elevation:hull.elevation})
        ocean.step(renderer,1/60,{boat:wake?hull.motion:null})
      }
    },
    update(renderer,_offset,spray,foam){
      align()
      ocean.update(renderer,ocean.time,{spray,foam})
      coast.update(hull.time,hull.sail.wind,spray)
    },
    cameraFloor:(x,z)=>Math.max(.55,land?.(x,z)??0),elevation:ocean.elevation,splash:ocean.splash,
    grid:ocean.simulation.size,transmission:false,reflections,
    dispose(){coast.dispose();crew.dispose();rig.dispose();venue.dispose();ocean.dispose()},
  }
}
