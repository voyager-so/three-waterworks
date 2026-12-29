import {panorama} from './panorama'
import {SUN} from '../src/waves'
import {fullResolution} from './dive-quality'
import {diveFocus,shelfShadow} from './dive-light'
import {splitRig} from './dive-split'
import {createManta} from './manta'
import {breachView} from './breach'
import {createPlants,shadePlants} from './plants'
import {Color,Mesh,Vector3} from 'three/webgpu'
import {coast,coastFinish} from './assets-coast'
import type { Scene } from 'three/webgpu'
import { createCaustics, createDivePass, createOcean } from '../src'
import { createDiveReef } from './reef'
import { createParticles } from './particles'
import type { Runtime } from './runtime'

export function createDive(scene:Scene,transmission:boolean,reflections=true):Runtime{
  const {geometry,rocks,grove}=coast('reef')
  // Rotate the island chain away from the ray's swimming lane. Keep
  // solid coastlines aligned with the same transform as the rock mesh.
  const angle=-.33,k=1.24
  geometry.rotateY(angle).scale(k,1,k)
  // The coast normally rests on a shallow sand bar. Close the skirts
  // below the deeper channel so there are no floating island cut edges.
  const p=geometry.attributes.position
  for(let i=0;i<p.count;i++){
    const h=p.getY(i)
    if(h<-.11)p.setY(i,h+Math.max(-12,(h+.11)*5))
  }
  for(const rock of rocks){
    const {x,z}=rock
    rock.x=k*(x*Math.cos(angle)+z*Math.sin(angle))
    rock.z=k*(z*Math.cos(angle)-x*Math.sin(angle))
    rock.radius*=k
  }
  const detail=fullResolution(reflections)
  const up=new Vector3(0,1,0)
  for(const plant of grove){
    const p=plant.root
    p.applyAxisAngle(up,angle)
    p.x*=k;p.z*=k
  }
  shadePlants(geometry,grove,new Vector3(-.6,.64,-.48))
  const plants=createPlants(scene,grove,{high:detail,density:.008,clear:24})
  const rim=coastFinish(undefined,detail?'reef':undefined)
  const islands=new Mesh(geometry,rim.material)
  scene.add(islands)
  const params=new URLSearchParams(globalThis.location?.search)
  // Opening a split shot uses the sheltered reef. A camera cut during
  // a running dive keeps the existing swell and simulation clock.
  const split=params.get('scene')==='dive'?params.get('split'):null
  const shot=split==='swim'?null:split??'hold'
  const sheltered=shot!==null&&(split!==null||params.get('camera')==='breach')
  // Clear water beyond the fringing reef. Extinction includes forward
  // scattering on the viewing ray, separate from diffuse downwelling.
  const sky=panorama('day',new Vector3(...SUN.reef),[.79,.81,.82],detail)
  const water={absorption:new Color(.25,.099,.077),deepColor:new Color(.004,.057,.162),
    scattering:new Color(.061,.18,.262),environment:sky?.environment}
  const ocean=createOcean(scene,{rocks,lighting:water,swellScale:sheltered?.14:1,
    underwater:true,transmission,internalReflections:reflections})
  sky?.install(ocean.sky.material)
  const light=createCaustics(ocean.simulation)
  const focus=detail?diveFocus(light.sample):null
  const sample=focus?.sample??light.sample
  const rig=shot===null?null:splitRig(scene,ocean.elevation,shot==='cross',shot==='swell',focus?.sample)
  const shadow=detail?shelfShadow(768,rig?.hull):null
  const manta=createManta(scene,shadow?p=>shadow.sample(p,sample(p)):light.sample)
  const reef=createDiveReef(scene,manta.light,detail,shadow?.bake)
  const particles=createParticles(scene,light,detail)
  const post=createDivePass({caustics:light,field:ocean.simulation,elevation:ocean.elevation,wetLens:true,
    meniscus:detail?'dome':false,depthLighting:detail,focusedShafts:detail,shaftBlocker:detail?rig?.hull:undefined,lighting:water})
  let previous=-1,mode='',swimTime=0
  return {
    ocean,ready:Promise.all([plants.ready,sky?.ready]).then(()=>{}),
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
    update(renderer,offset,spray,foam){
      ocean.update(renderer,ocean.time,{spray,foam})
      plants.update(ocean.time)
      sky?.update(ocean.time)
      rim.time.value=ocean.time
      swimTime=ocean.time+offset
      manta.update(swimTime)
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
      reef.swim(swimTime,camera.position,manta.center,manta.forward)
      post.update(renderer,ocean.time)
      post.render(renderer,scene,camera)
    },
    grid:ocean.simulation.size,transmission,reflections,
    dispose(){
      plants.dispose()
      sky?.dispose()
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
