import {panorama} from './panorama'
import { Color, Vector3, type Node, type Scene } from 'three/webgpu'
import { float, instanceIndex, texture, uint, uv, varying, vec2 } from 'three/tsl'
import { frothTexture } from '../src/spectral/froth'
import { createRiverField, createRiverSurface, createRiverSpray } from '../src'
import { sandExtinction } from '../src/coast/shade'
import { createWetness } from '../src/wetness'
import { createBackwash } from '../src/backwash'
import { cove, coveSun, tidalBed, tidalState, incoming } from './tidal-bed'
import { createStacks } from './stacks'
import { createIntertidal } from './tidal-sand'
import type { Runtime } from './runtime'

export function createCove(scene:Scene,transmission:boolean,reflections:boolean,high=true,medium=false):Runtime{
  const field=createRiverField(tidalState(),{...cove,inletStage:0,inletSpeed:0,outletClosed:true})
  const film=createBackwash(field.state,{drySeconds:5.1})
  const pores=createWetness(field.state,{drySeconds:14400})
  const rocks=createStacks(scene,high)
  const beach=createIntertidal(scene,film.film,field.foam,pores.wetness,high,rocks.sunAt)
  // The river surface has one path length. Combine the two reef
  // coefficients with 40 mg/L of sand in this sheltered inlet.
  const direction=new Vector3(...coveSun)
  const sky=panorama('evening',direction,[1.12,.62,.365],high)
  sky?.install(beach.sky)
  const lighting={sun:{direction,color:new Color(1.48,.84,.32)},environment:sky?.environment,scattering:new Color(.034,.122,.12),foam:.83,
    absorption:new Color(.477,.1752,.1268).addScalar(2*sandExtinction(40))}
  const surface=createRiverSurface(scene,field,{...cove,transmission,reflections,backwash:film.film,lighting,
    detailedSwash:high||medium,quality:medium?'medium':'high',sunAt:rocks.sunAt})
  const spray=createRiverSpray(scene,field,cove)
  const drops=high?frothTexture():undefined
  if(drops){
    // Resolve bright droplets within a plume. Move the pattern with its
    // launch quad. Plume and two drops stay in order during compaction.
    const material=spray.mesh.material
    const coord=varying(uv().mul(.39).add(float(instanceIndex.mod(uint(3))).mul(vec2(.18,.374)).fract()))
    const grain=texture(drops,coord)
    const cluster=grain.g.add(grain.a.sub(grain.b).mul(.3)).smoothstep(.38,.87)
    material.opacityNode=(material.opacityNode as Node<'float'>).mul(cluster.mul(1.23).add(.086))
  }
  let tick=0,carry=0,initialized=false
  return {
    ready:Promise.all([rocks.ready,beach.ready,sky?.ready]).then(()=>{}),
    sunDepth:rocks.sunDepth,
    get time(){return tick/60},
    boat:()=>null,
    step(renderer,dt,_wake,flow){
      carry+=Math.min(dt,.05)*60
      while(carry>=1-1e-9){
        const {stage,speed}=incoming(tick/60,flow)
        field.setInlet(stage,speed)
        field.step(renderer,1/60)
        film.step(renderer,1/60)
        pores.step(renderer,1/60)
        initialized=true
        tick++
        carry=Math.max(0,carry-1)
      }
    },
    prepare(renderer,camera,showSpray){
      if(!initialized){film.step(renderer,0);pores.step(renderer,0);initialized=true}
      if(showSpray)spray.prepare(renderer,camera)
    },
    update(renderer,_phase,showSpray,foam){
      sky?.update(tick/60)
      beach.update(tick/60,foam)
      surface.update(renderer,tick/60,{foam})
      spray.update(renderer,tick/60,{enabled:showSpray})
    },
    cameraFloor:(x,z)=>Math.max(1.42,tidalBed(x,z)+.58,rocks.cameraFloor(x,z)),
    elevation:(x,z)=>Math.max(0,tidalBed(x,z)),
    splash(x,z,strength){if(tidalBed(x,z)<1)field.splash(x,z,strength)},
    grid:[cove.width,cove.height],
    transmission,reflections,
    dispose(){drops?.dispose();sky?.dispose();spray.dispose();surface.dispose();rocks.dispose();beach.dispose();pores.dispose();film.dispose();field.dispose()},
  }
}
