import { createJetDrive } from './jet-loads'
import { createFountain } from './fountain'
import type { Scene, Node } from 'three/webgpu'
import { uniform, wgslFn } from 'three/tsl'
import { createBasinField } from '../src/basin/field'
import { createBasinSurface } from '../src/basin/surface'
import { createCrowns } from '../src/basin/crowns'
import { createCistern, cisternSunWGSL, cisternSun, shadeMosaic } from './cistern'
import { createPoolLight, poolRippleWGSL } from './pool-light'
import type { Runtime } from './runtime'

const ripple=wgslFn(poolRippleWGSL)
export function createBath(scene:Scene,reflections:boolean):Runtime{
  const field=createBasinField()
  const light=createPoolLight(field.field,cisternSunWGSL,320)
  const gallery=createCistern(scene,light.light)
  const fountain=createFountain(scene)
  const drive=createJetDrive(fountain.impacts,field.setPressures)
  const time=uniform(0)
  const water=createBasinSurface(field,{
    bedDepth:1.8,sun:[-.42,.86,-.29],sunlight:cisternSun,reflections,
    receiver:(p,n)=>shadeMosaic(p,n,light.light(p)),
    ripples:p=>ripple(p,time) as Node<'vec3'>,
  })
  const crowns=createCrowns(scene)
  scene.add(water.mesh)
  let lit=-1
  return {
    get time(){return field.time},
    boat:()=>null,grid:[field.columns,field.rows],
    transmission:true,reflections,
    cameraFloor:(x,z)=>Math.max(gallery.cameraFloor(x,z),fountain.cameraFloor(x,z)),
    elevation:()=>0,
    splash(x,z,strength){
      if(Math.abs(x)>6||Math.abs(z)>9)return
      field.splash(x,z,strength)
      crowns.splash(x,z,field.time,strength)
    },
    step(renderer,dt,_wake,flow){
      drive(dt,flow,seconds=>field.step(renderer,seconds))
      time.value=field.time
    },
    prepare(renderer){
      if(lit!==field.time){
        light.update(renderer,field.time)
        lit=field.time
      }
    },
    update(renderer,_offset,showSpray,foam,flow){
      fountain.update(field.time,showSpray,foam,flow)
      water.foam.value=foam
      crowns.update(renderer,field.time,{enabled:showSpray})
      gallery.update(field.time)
    },
    dispose(){
      crowns.dispose()
      water.dispose()
      fountain.dispose()
      gallery.dispose()
      light.dispose()
      field.dispose()
    },
  }
}
