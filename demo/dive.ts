import {fullResolution} from './dive-quality'
import {diveFocus,shelfShadow} from './dive-light'
import {splitRig} from './dive-split'
import {createManta} from './manta'
import {breachView} from './breach'
import {Color,Mesh} from 'three/webgpu'
import {coast,coastFinish} from './assets-coast'
import type { Scene } from 'three/webgpu'
import { createCaustics, createDivePass, createOcean } from '../src'
import { createDiveReef } from './reef'
import { createParticles } from './particles'
import type { Runtime } from './runtime'

export function createDive(scene:Scene,transmission:boolean,reflections=true):Runtime{
  const {geometry,rocks}=coast('reef')
  // Rotate the island chain away from the ray's swimming lane. Keep
  // solid coastlines aligned with the same transform as the rock mesh.
  const angle=-.33,k=1.24
  geometry.rotateY(angle).scale(k,1,k)
  for(const rock of rocks){
    const {x,z}=rock
    rock.x=k*(x*Math.cos(angle)+z*Math.sin(angle))
    rock.z=k*(z*Math.cos(angle)-x*Math.sin(angle))
    rock.radius*=k
  }
  const detail=fullResolution(reflections)
  const rim=coastFinish(undefined,detail?'reef':undefined)
  const islands=new Mesh(geometry,rim.material)
  scene.add(islands)
  const params=new URLSearchParams(globalThis.location?.search)
  // Opening a split shot uses the sheltered reef. A camera cut during
  // a running dive keeps the existing swell and simulation clock.
  const split=params.get('scene')==='dive'?params.get('split'):null
  const shot=split==='swim'?null:split??'hold'
  const sheltered=shot!==null&&(split!==null||params.get('camera')==='breach')
  // Jerlov IB at 600, 550 and 450 nm (Applied Optics 61, table 7,
  // doi:10.1364/AO.470464). Beam extinction is absorption + scattering.
  // Deep colour is 2.3 bb/(a+bb) for the scene exposure, with estimated
  // backscatter bb = [0.00289, 0.00329, 0.00499] per metre.
  const water={absorption:new Color(.345,.1875,.1757),deepColor:new Color(.029,.110,.251),
    scattering:new Color(.09,.41,.49)}
  // White suspended matter in the surface layer on the sheltered
  // shot. Increase both beam extinction and returned blue-green light.
  if(sheltered){
    water.absorption.addScalar(.052)
    water.deepColor.setRGB(.024,.126,.272)
  }
  const ocean=createOcean(scene,{rocks,lighting:water,volumetricSky:sheltered&&detail,swellScale:sheltered?.14:1,
    underwater:true,transmission,internalReflections:reflections})
  const light=createCaustics(ocean.simulation)
  const focus=detail?diveFocus(light.sample):null
  const sample=focus?.sample??light.sample
  const rig=shot===null?null:splitRig(scene,ocean.elevation,shot==='cross',shot==='swell',focus?.sample)
  const shadow=detail?shelfShadow(768,rig?.hull):null
  const manta=createManta(scene,shadow?p=>shadow.sample(p,sample(p)):light.sample)
  const reef=createDiveReef(scene,manta.light,detail,shadow?.bake)
  const particles=createParticles(scene,light)
  const post=createDivePass({caustics:light,field:ocean.simulation,elevation:ocean.elevation,wetLens:true,
    meniscus:detail,depthLighting:detail,shaftBlocker:detail?rig?.hull:undefined,lighting:water})
  let previous=-1,mode=''
  return {
    ocean,
    get time(){return ocean.time},
    boat:()=>null,
    cameraFloor:reef.cameraFloor,
    elevation:ocean.elevation,splash:ocean.splash,
    viewMode(next){
      if(mode!==next)post.resetLens()
      mode=next
      rig?.visible(mode==='breach')
    },
    step(renderer,dt){
      ocean.step(renderer,dt)
      if(mode==='breach')post.update(renderer,ocean.time,{position:rig?.eye(ocean.time)??breachView(ocean.time,ocean.elevation)})
    },
    update(renderer,_offset,spray,foam){
      ocean.update(renderer,ocean.time,{spray,foam})
      rim.time.value=ocean.time
      manta.update(ocean.time)
      reef.update(ocean.time)
      particles.update(ocean.time,spray)
    },
    render(renderer,camera){
      if(previous!==ocean.time){
        light.update(renderer,ocean.time)
        focus?.update(renderer,ocean.time)
        previous=ocean.time
      }
      if(rig&&mode==='breach')camera=rig.place(camera,ocean.time)
      reef.swim(ocean.time,camera.position,manta.center,manta.forward)
      post.update(renderer,ocean.time)
      post.render(renderer,scene,camera)
    },
    grid:ocean.simulation.size,transmission,reflections,
    dispose(){
      rig?.dispose()
      post.dispose()
      islands.removeFromParent()
      geometry.dispose()
      rim.material.dispose()
      particles.dispose()
      reef.dispose()
      manta.dispose()
      shadow?.map.dispose()
      focus?.dispose()
      light.dispose()
      ocean.dispose()
    },
  }
}
