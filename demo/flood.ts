import { createTownHills } from './town-hills'
import { createFlotsam } from './flotsam'
import type { Scene } from 'three/webgpu'
import { createRiverSurface } from '../src'
import { createFloodSpray } from '../src/flood-spray'
import { createWetness } from '../src/wetness'
import { createFloodField,FLOOD_GRID,GATE_RADIUS,GATE_Z,floodBed } from './flood-field'
import { createTown,townSun } from './town'
import { createQuay } from './quay'
import type { Runtime } from './runtime'

export function createFlood(scene:Scene,transmission:boolean,reflections:boolean):Runtime{
  const solver=createFloodField()
  const {field,width,height,dx}=solver
  const film=createWetness(field.state,{drySeconds:18})
  const town=createTown(scene)
  const hills=createTownHills(scene,field.state)
  const street=createQuay(scene,town.sunAt,townSun,film.wetness,width,height,dx,GATE_RADIUS,GATE_Z)
  const cargo=createFlotsam(scene,field.state,town.sunAt,{...FLOOD_GRID,wakeFoam:field.foam,
    sluice:{row:height/2+GATE_Z/dx,left:0,right:0}})
  const surface=createRiverSurface(scene,field,{...FLOOD_GRID,
    sun:townSun,sunAt:town.sunAt,grade:.04,stage:.56,reflectionHeight:4,reflections,transmission,
    upstreamExtension:0,downstreamExtension:0})
  const spray=createFloodSpray(scene,field,{...FLOOD_GRID,sunAt:town.sunAt})
  let tick=0,carry=0,wet=false
  return {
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
      street.update(solver.opening)
      hills.update(tick/60)
      surface.update(renderer,tick/60,{foam})
    },
    cameraFloor:(x,z)=>floodBed(x,z)+1.5+1.75*Math.min(1,Math.max(0,(-z-12)/6)),
    elevation:(_x,z)=>-.04*z+.24,
    splash(x,z,strength){
      if(Math.abs(x)<15.9&&Math.abs(z)<23.9&&floodBed(x,z)<2)field.splash(x,z,strength)
    },
    grid:[width,height],transmission,reflections,
    dispose(){spray.dispose();cargo.dispose();surface.dispose();street.dispose();town.dispose();film.dispose();hills.dispose();solver.dispose()},
  }
}
