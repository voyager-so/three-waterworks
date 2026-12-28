import {createManta} from './manta'
import {breachView} from './breach'
import {Mesh} from 'three/webgpu'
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
  const rim=coastFinish()
  const islands=new Mesh(geometry,rim.material)
  scene.add(islands)
  const ocean=createOcean(scene,{rocks,underwater:true,transmission,internalReflections:reflections})
  const light=createCaustics(ocean.simulation)
  const manta=createManta(scene,light.sample)
  const reef=createDiveReef(scene,manta.light)
  const particles=createParticles(scene,light)
  const post=createDivePass({caustics:light,field:ocean.simulation,elevation:ocean.elevation,wetLens:true})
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
    },
    step(renderer,dt){
      ocean.step(renderer,dt)
      if(mode==='breach')post.update(renderer,ocean.time,{position:breachView(ocean.time,ocean.elevation)})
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
        previous=ocean.time
      }
      reef.swim(ocean.time,camera.position,manta.center,manta.forward)
      post.update(renderer,ocean.time)
      post.render(renderer,scene,camera)
    },
    grid:ocean.simulation.size,transmission,reflections,
    dispose(){
      post.dispose()
      islands.removeFromParent()
      geometry.dispose()
      rim.material.dispose()
      particles.dispose()
      reef.dispose()
      manta.dispose()
      light.dispose()
      ocean.dispose()
    },
  }
}
