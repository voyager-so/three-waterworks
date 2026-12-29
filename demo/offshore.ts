import {sprayRing} from './spray-field'
import {weatherSkies} from './panorama'
import {saltPaint} from './vessel-paint'
import {vesselWake} from './vessel-wake'
import { createSpray } from '../src/spray'
import type {OceanSettings} from './ocean-settings'
import { FrontSide, Vector3, type Node, type Scene } from 'three/webgpu'
import { uniform } from 'three/tsl'
import { bluewaterPreset, createBluewater, createHullContact, createSpectralProbe, createInteractionField, type SkyStyle } from '../src'
import { createCutter, cutterContact, cutterStations } from './cutter'
import { createPassageHelm, passageRoute } from './passage'
import { createBeacons } from './beacons'
import { createLiveVessel, createVesselMotion } from './vessel'
import {createLocalSampler} from '../src/spectral/local'
import {plating,bowLoad} from './plating'
import { createBowSpray,cutterSurface } from './bow'
import type { Runtime } from './runtime'

export function createOffshore(scene:Scene,rescue=false,reflections=false,passage=false,water:OceanSettings={},explore=false,contactEnabled=true,high=true):Runtime{
  const storm=water.storm&&(water.windSpeed??28)>=18?bluewaterPreset('gale'):undefined
  const windSpeed=water.windSpeed??storm?.windSpeed??(passage?11:14)
  const young=!rescue&&!passage&&windSpeed>=14?bluewaterPreset('storm'):undefined
  const size=water.spectrumSize??256
  const waterSettings={windSpeed,storm:!!storm,meshDensity:water.meshDensity??8,waveShadows:water.waveShadows??true,
    reflectionScale:rescue&&reflections?water.reflectionScale??.5:undefined}
  const pool=createInteractionField({moving:rescue||passage||explore,size:257,style:'storm',swellScale:0})
  const gale=young?Math.min(1,Math.max(0,(windSpeed-15)/6)):0
  // A short local squall crosses the older, longer-period Atlantic sea.
  // Keep the explicit crossing-swell control independent of wind speed.
  const remote=young?.swell
  const swell=water.crossSwell?{direction:-.45,windSpeed:11,fetch:200000}:remote&&{
    direction:remote.direction+.92*gale,windSpeed:remote.windSpeed+4*gale,fetch:remote.fetch+35000*gale,
  }
  const weather=storm??{
    seaAge:young?.seaAge,lowOvercast:young?.lowOvercast,
    swell,fetch:(young?.fetch??140000)*(1-.67*gale),
    direction:1.04+1.31*gale,choppiness:1.35+.53*gale,
  }
  // Passage runs north along +Z. Meet the wind sea on the port
  // bow instead of surfing at nearly the crest speed.
  const headSea=passage&&storm
  const skies=weatherSkies(high,rescue,rescue&&!passage)
  const opening=skies&&rescue?new Vector3(-.37,.153,-.92):undefined
  // The gale separates the colour of entrained air from the light
  // through the crest. A single scattering override would tint both.
  const lighting=skies&&{environment:skies.environment,deepColor:skies.deepColor,
    scattering:storm&&!rescue?undefined:skies.scattering}
  const sea=createBluewater(scene,{...weather,lighting,
    interaction:pool,size,...waterSettings,sky:passage?'sunset':'storm',
    direction:headSea?-1.79:weather.direction,
    swell:water.crossSwell?swell:headSea?{...storm.swell!,direction:-.94}:weather.swell,reflections:rescue&&reflections})
  skies?.install(sea.sky)
  // Put the gale sky just inside the far plane so the opaque sea
  // occludes the lower hemisphere before shading the moving clouds.
  if(storm){
    sea.sky.mesh.geometry.scale(17,17,17)
    sea.sky.mesh.renderOrder=1000
  }
  // The offshore camera stays above the water. Folded crests can
  // overlap, but the first visible intersection is front-facing.
  if(young||storm)sea.mesh.material.side=FrontSide
  const spectra=sea.waves.bands.map(b=>b.spectrum)
  const probe=createSpectralProbe(spectra,{maxModes:rescue?4096:1024})
  const clock=uniform(rescue?0:5)
  const cutter=rescue?createCutter(scene,!!storm,high):null
  const contact=cutter&&(!passage||high)&&contactEnabled?createHullContact({capacity:1}):undefined
  const waterline=cutter&&contact?.add(cutter.root,cutterContact)
  const local=createLocalSampler(pool),{surface}=cutterSurface(sea.waves)
  const film=cutter&&contact&&high?plating([cutter.root],cutterStations,cutterContact,p=>surface(p).add(local(p).x),true):null
  if(cutter&&film)cutter.material.colorNode=cutter.paint(film.level)
  if(cutter&&!passage)saltPaint(cutter.material,.32,!!film)
  if(cutter&&contact&&waterline){
    contact.apply(sea.mesh.material,{sun:sea.sky.sun})
    const paint=cutter.material.colorNode as Node<'vec3'>
    cutter.material.colorNode=film?film.paint(paint):contact.paint(paint,waterline.id)
  }
  const live=cutter&&(passage||explore)?createLiveVessel(cutter.root,probe,passageRoute(0),!!storm):null
  const course=live?createPassageHelm(live.tick):null
  const marks=passage?createBeacons(scene,probe,sea.sky,high):null
  const radius=62
  const motion=cutter&&!live?createVesselMotion(cutter.root,probe,radius,!!storm):null
  const wash=motion?vesselWake(sea.mesh.material,pool,2,sea.foam,radius):null
  const bow=cutter?createBowSpray(scene,cutter.root,sea.waves,sea.sky,pool,!!storm,high,film??undefined,sea.mesh.material):null
  if(cutter)pool.setHullScale(2.7)
  let pose=live?.display(passageRoute(0),0)??motion?.update(0)??null
  const elevation=(x:number,z:number)=>probe.sample(x,z,clock.value,{modeLimit:1024}).height
  const incident=(x:number,z:number)=>probe.sample(x,z,clock.value,{modeLimit:512}).height
  const spray=createSpray(clock,{style:'storm',capacity:4096,elevation,swellScale:0,drainage:!!contact&&!film})
  const ring=bow&&cutter?sprayRing(bow.field,spray.mesh,uniform(cutter.root.position)):null
  if(!ring)scene.add(spray.mesh)
  let initialized=false,draining=true,underWay=true
  // A release depends on the previous waterline, including skipped draws.
  function sampleContact(){
    if(!pose||!contact)return
    waterline?.motion({x:pose.vx,z:pose.vz})
    contact.update(clock.value,film?undefined:elevation,draining?spray.drip:undefined)
  }
  return {
    ready:skies?.ready,waterSettings,pilot:course?.pilot,
    get time(){return clock.value},
    boat:()=>pose,
    step(renderer,dt,wake){
      underWay=wake
      dt=Math.min(dt,.05)
      if(course&&live){
        course.pilot.step(renderer,dt)
        clock.value=course.time
        pose=live.display(course.display(),course.fraction)
        pool.follow(renderer,pose.x,pose.z)
      }else clock.value+=dt
      if(motion){
        pose=motion.update(clock.value)
        // Keep the extra ten metres of simulation astern of the jets.
        pool.follow(renderer,pose.x-10*Math.sin(pose.heading),pose.z-10*Math.cos(pose.heading))
        wash?.update(clock.value,pose,wake?Math.hypot(pose.vx,pose.vz):0)
      }
      if(pose)bow?.record(clock.value,pose)
      sampleContact()
      const source=film&&cutter&&pose&&wake?{...pose,bowLoad:bowLoad(cutter.root,incident,1.23,4.72,-.35,.75)}:pose
      pool.step(renderer,dt,{boat:wake?source:null})
      if(film){
        sea.waves.update(renderer,clock.value)
        film.step(renderer,clock.value)
      }
      spray.step(renderer,dt,{boat:null})
    },
    prepare(renderer,_camera,enabled){
      sea.update(renderer,clock.value,{spray:enabled})
      skies?.key()
      if(pose)marks?.update(clock.value,pose.x,pose.z)
      if(cutter&&pose){
        sea.setVessel(pose.x,pose.z,pose.heading,pose.heave,13.1,4)
        cutter.update(clock.value,sea.sky.sun.value,sea.sky.sunColor.value)
        bow!.update(clock.value,pose,enabled&&underWay)
        draining=enabled
        if(clock.value===0){sampleContact();film?.step(renderer,0)}
      }
      initialized=true
    },
    render(renderer,camera){
      sea.prepare(renderer,camera)
      renderer.render(scene,camera)
    },
    weather(renderer,style:SkyStyle){
      sea.sky.update(renderer,clock.value,{style,direction:style==='storm'?opening:undefined})
      skies?.update(renderer,clock.value,style)
    },
    update(_renderer,_offset,enabled,foam){
      sea.foam.value=foam
      if(ring)ring(clock.value,enabled)
      else spray.mesh.visible=enabled
    },
    cameraFloor(x,z){
      const clearance=elevation(x,z)+.78
      if(!storm)return Math.max(.9,clearance,(pose?.heave??0)+.28)
      // The eye follows the slower swell while short chop passes beneath it.
      const deck=probe.sample(x,z,clock.value,{modeLimit:96}).height
      return Math.max(clearance,deck+1.28)
    },
    elevation,
    splash(x,z,strength){
      if(!initialized)return
      pool.splash(x,z,strength)
      spray.splash(x,z,strength)
    },
    grid:[size,size],
    transmission:false,reflections:rescue&&reflections,
    dispose(){skies?.dispose();wash?.dispose();film?.dispose();contact?.dispose();marks?.dispose();bow?.dispose();cutter?.dispose();spray.dispose();sea.dispose();pool.dispose()},
  }
}
