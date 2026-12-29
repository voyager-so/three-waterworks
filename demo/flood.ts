import { floodWater } from './flood-water'
import { drift } from './drift'
import { createTownHills } from './town-hills'
import { createFlotsam } from './flotsam'
import { Color,type Scene } from 'three/webgpu'
import { createRiverSurface } from '../src'
import { createFloodSpray } from '../src/flood-spray'
import { createWetness } from '../src/wetness'
import { createFloodField,FLOOD_GRID,GATE_RADIUS,GATE_Z,floodBed } from './flood-field'
import { createTown,townSun } from './town'
import { marketSun } from './town-light'
import { createQuay } from './quay'
import type { Runtime } from './runtime'

export function createFlood(scene:Scene,transmission:boolean,reflections:boolean,high=true,medium=false):Runtime{
  const solver=createFloodField(high)
  const {field,width,height,dx}=solver
  const skin=high?floodWater(field.state):undefined
  const water=skin?.state??field.state
  const wood=high?drift(scene,field.state,width,height,dx,true):undefined
  const film=createWetness(field.state,{drySeconds:18})
  const sun=high?marketSun:townSun
  const town=createTown(scene,high,{...FLOOD_GRID,state:water,wetness:film.wetness})
  const hills=createTownHills(scene,field.state,sun)
  const street=createQuay(scene,town.sunAt,sun,film.wetness,width,height,dx,GATE_RADIUS,GATE_Z)
  const cargo=createFlotsam(scene,field.state,town.sunAt,{...FLOOD_GRID,wakeFoam:field.foam,
    sluice:{row:height/2+GATE_Z/dx,left:0,right:0}},high)
  const surface=createRiverSurface(scene,{state:water,foam:field.foam},{
    detailedRapids:high||medium,quality:medium?'medium':'high',sediment:high||medium,
    lighting:{sun:{direction:sun,color:new Color(1.37,.85,.47)},
      scattering:high?new Color(.096,.079,.05):new Color(.184,.127,.078),
      absorption:high?new Color(6.4,7.1,7.8):new Color(4.9,5.3,5.7)},
    ...FLOOD_GRID,
    sun,sunAt:town.sunAt,grade:.04,stage:high?1.04:.56,reflectionHeight:4,reflections,transmission,
    upstreamExtension:0,downstreamExtension:0})
  const spray=createFloodSpray(scene,field,{...FLOOD_GRID,sediment:high,lighting:{sun:{direction:sun,color:new Color(1.46,.91,.46)}},sunAt:town.sunAt})
  let tick=0,carry=0,wet=false
  return {
    ready:town.ready,
    get time(){return tick/60},
    boat:()=>null,
    step(renderer,dt,_wake,flow){
      carry+=Math.min(dt,.05)*60
      solver.setGate(Math.max(0,Math.min(1,(flow-.25)/1.25)))
      while(carry>=1-1e-9){
        solver.step(renderer,1/60)
        const half=solver.opening*GATE_RADIUS
        cargo.setSluice(-half,half)
        cargo.step(renderer,1/60)
        wood?.step(renderer,1/60)
        film.step(renderer,1/60)
        wet=true
        tick++
        carry=Math.max(0,carry-1)
      }
    },
    prepare(renderer,camera,enabled){
      if(!wet){film.step(renderer,0);wet=true}
      spray.update(renderer,tick/60,{enabled})
      if(enabled)spray.prepare(renderer,camera)
    },
    update(renderer,_phase,_spray,foam){
      skin?.update(renderer,tick/60)
      town.update?.(tick/60)
      street.update(solver.opening)
      hills.update(tick/60)
      surface.update(renderer,tick/60,{foam})
    },
    cameraFloor:(x,z)=>floodBed(x,z,high)+1.5+1.75*Math.min(1,Math.max(0,(-z-12)/6)),
    elevation:(_x,z)=>-.04*z+.24,
    splash(x,z,strength){
      if(Math.abs(x)<15.9&&Math.abs(z)<23.9&&floodBed(x,z,high)<2)field.splash(x,z,strength)
    },
    grid:[width,height],transmission,reflections,
    dispose(){wood?.dispose();spray.dispose();cargo.dispose();surface.dispose();skin?.dispose();street.dispose();town.dispose();film.dispose();hills.dispose();solver.dispose()},
  }
}
