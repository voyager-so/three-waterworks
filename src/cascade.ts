import type { WebGPURenderer, Scene } from 'three/webgpu'
import { cascadeConfig, impactZ, type CascadeSettings } from './cascade-config.js'
import { createCascadeEffects } from './cascade-effects.js'
import { createCascadeSheet } from './cascade-sheet.js'
import type { InteractionField } from './interaction.js'

/** A ballistic sheet and its impact effects share one trajectory.
 * The pool is separately owned. Call drive before stepping it and
 * clear its persistent inflow when removing the cascade on its own. */
export function createCascade(scene:Scene,options:Partial<CascadeSettings>={}){
  const config=cascadeConfig(options)
  const z=impactZ(config)
  const sheet=createCascadeSheet(scene,config)
  const effects=createCascadeEffects(scene,config)
  let flow=config.discharge,time=0,disposed=false
  return {
    mesh:sheet.mesh,
    impactZ:z,
    get time(){return time},
    drive(pool:InteractionField,{discharge=flow}:{discharge?:number}={}){
      if(disposed)throw Error("Cascade has been disposed")
      if(!Number.isFinite(discharge)||discharge<.25||discharge>1.5)throw RangeError("Invalid discharge")
      pool.setInflow(0,z,config.width,discharge)
      flow=discharge
    },
    update(renderer:WebGPURenderer,t:number,{spray=true,foam=1,discharge=flow}:{spray?:boolean;foam?:number;discharge?:number}={}){
      if(disposed)throw Error("Cascade has been disposed")
      effects.update(t,spray,foam,discharge)
      sheet.update(renderer,t,{discharge})
      time=t
      flow=discharge
    },
    dispose(){
      if(disposed)return
      disposed=true
      sheet.dispose()
      effects.dispose()
    },
  }
}
