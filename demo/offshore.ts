import { createSpray } from '../src/spray'
import type {OceanSettings} from './ocean-settings'
import { type Scene } from 'three/webgpu'
import { uniform } from 'three/tsl'
import { createBluewater, createSpectralProbe, createInteractionField, type SkyStyle } from '../src'
import { createCutter } from './cutter'
import { createPassageHelm, passageRoute } from './passage'
import { createBeacons } from './beacons'
import { createLiveVessel, createVesselMotion } from './vessel'
import { createBowSpray } from './bow'
import type { Runtime } from './runtime'

export function createOffshore(scene:Scene,rescue=false,reflections=false,passage=false,water:OceanSettings={},explore=false):Runtime{
  const waterSettings={meshDensity:water.meshDensity??8,waveShadows:water.waveShadows??true,
    reflectionScale:rescue&&reflections?water.reflectionScale??.5:undefined}
  const pool=createInteractionField({moving:passage||explore,size:257,style:'storm',swellScale:0})
  const sea=createBluewater(scene,{interaction:pool,...waterSettings,sky:passage?'sunset':'storm',windSpeed:passage?11:14,
    reflections:rescue&&reflections,fetch:140000,direction:1.04,choppiness:1.35})
  const spectra=sea.waves.bands.map(b=>b.spectrum)
  const probe=createSpectralProbe(spectra,{maxModes:rescue?4096:1024})
  const clock=uniform(rescue?0:5)
  const cutter=rescue?createCutter(scene):null
  const live=cutter&&(passage||explore)?createLiveVessel(cutter.root,probe,passageRoute(0)):null
  const course=live?createPassageHelm(live.tick):null
  const marks=passage?createBeacons(scene,probe,sea.sky):null
  const motion=cutter&&!live?createVesselMotion(cutter.root,probe):null
  const bow=cutter?createBowSpray(scene,cutter.root,sea.waves,sea.sky,pool):null
  if(cutter)pool.setHullScale(2.7)
  let pose=live?.display(passageRoute(0),0)??motion?.update(0)??null
  const elevation=(x:number,z:number)=>probe.sample(x,z,clock.value,{modeLimit:1024}).height
  const spray=createSpray(clock,{style:'storm',capacity:4096,elevation,swellScale:0})
  scene.add(spray.mesh)
  let initialized=false
  return {
    waterSettings,pilot:course?.pilot,
    get time(){return clock.value},
    boat:()=>pose,
    step(renderer,dt,wake){
      dt=Math.min(dt,.05)
      if(course&&live){
        course.pilot.step(renderer,dt)
        clock.value=course.time
        pose=live.display(course.display(),course.fraction)
        pool.follow(renderer,pose.x,pose.z)
      }else clock.value+=dt
      if(motion)pose=motion.update(clock.value)
      pool.step(renderer,dt,{boat:wake?pose:null})
      spray.step(renderer,dt,{boat:null})
    },
    prepare(renderer,_camera,enabled){
      sea.update(renderer,clock.value,{spray:enabled})
      if(pose)marks?.update(clock.value,pose.x,pose.z)
      if(cutter&&pose){
        sea.setVessel(pose.x,pose.z,pose.heading,pose.heave,13.1,4)
        cutter.update(clock.value,sea.sky.sun.value,sea.sky.sunColor.value)
        bow!.update(clock.value,pose,enabled)
      }
      initialized=true
    },
    render(renderer,camera){
      sea.prepare(renderer,camera)
      renderer.render(scene,camera)
    },
    weather(renderer,style:SkyStyle){sea.sky.update(renderer,clock.value,{style})},
    update(_renderer,_offset,enabled,foam){
      sea.foam.value=foam
      spray.mesh.visible=enabled
    },
    cameraFloor:(x,z)=>Math.max(.9,elevation(x,z)+.78,(pose?.heave??0)+.28),
    elevation,
    splash(x,z,strength){
      if(!initialized)return
      pool.splash(x,z,strength)
      spray.splash(x,z,strength)
    },
    grid:[256,256],
    transmission:false,reflections:rescue&&reflections,
    dispose(){marks?.dispose();bow?.dispose();cutter?.dispose();spray.dispose();sea.dispose();pool.dispose()},
  }
}
