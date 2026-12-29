import { Color, type Scene } from 'three/webgpu'
import { createParticleField } from '../src/particles/field'
import { createParticleRenderer } from '../src/particles/renderer'
import { createParticleCaustics } from '../src/particles/caustics'
import { createShipFrame, ballastDomain, ballastFill } from './ballast-motion'
import { createBallastDeck } from './ballast-deck'
import { createRoadstead } from './blue-hour'
import type { Runtime } from './runtime'

export function createBallast(scene:Scene,spacing=.1):Runtime{
  const ship=createShipFrame()
  const field=createParticleField({spacing,domain:ballastDomain,fill:ballastFill,aeration:true,anisotropy:spacing<=.11})
  const surface=createParticleRenderer(field.positions,{spacing,sun:ship.frame.sun,aeration:field.aeration,
    ellipsoids:field.ellipsoids,
    glass:spacing<=.11?{...ballastDomain,get time(){return field.time}}:undefined,
    microbubbles:'spray',tracedRefraction:true,lighting:{
      absorption:new Color(.39,.134,.091),scattering:new Color(.01,.069,.091),foam:.67,
    }})
  const lighting=createParticleCaustics(field.positions,{spacing,...ballastDomain})
  const deck=createBallastDeck(scene,lighting.sample)
  const sky=createRoadstead(scene,spacing<=.11)
  let pending=0,lightTime=-1
  const step=1/120
  return {
    ready:sky.ready,
    get time(){return field.time},
    boat:()=>null,
    step(renderer,dt,_wake,flow){
      pending+=Math.min(dt,.05)
      while(pending>=step-1e-10){
        const {gravity}=ship.tick(field.time+step,step,(flow-.25)*1.2)
        field.setGravity(gravity.x,gravity.y,gravity.z)
        field.step(renderer,step)
        pending=Math.max(0,pending-step)
      }
    },
    prepare(renderer){
      if(lightTime===field.time)return
      field.updateEllipsoids(renderer)
      surface.setSun(ship.frame.sun)
      lighting.update(renderer,field.time,{direction:ship.frame.sun})
      lightTime=field.time
    },
    update(){
      const {roll,pitch}=ship.frame
      deck.update(field.time,roll,pitch)
      sky.update(field.time,roll,pitch)
    },
    render(renderer,camera){surface.render(renderer,scene,camera)},
    cameraFloor:()=>1.3,elevation:()=>0,splash(){},
    grid:field.count,transmission:true,reflections:true,
    dispose(){sky.dispose();deck.dispose();lighting.dispose();surface.dispose();field.dispose()},
  }
}
