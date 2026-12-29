import type { WebGPURenderer, Scene } from 'three/webgpu'
import { cascadeConfig, impactZ, type CascadeSettings } from './cascade-config.js'
import { createCascadeEffects } from './cascade-effects.js'
import { createCascadeSheet } from './cascade-sheet.js'
import { hz } from './cascade-launch.js'
import { landingMap } from './cascade-landing.js'
import { packetInflows, type InteractionField } from './interaction.js'

/** A ballistic sheet and its impact effects share one trajectory.
 * The pool is separately owned. Call drive before stepping it. */
export function createCascade(scene:Scene,options:Partial<CascadeSettings>={}){
  const config=cascadeConfig(options)
  const z=impactZ(config)
  const sheet=createCascadeSheet(scene,config)
  const map=landingMap(config)
  const effects=createCascadeEffects(scene,config,map)
  let flow=config.discharge,time=0,disposed=false
  let receiver:InteractionField|undefined
  let passes:ReturnType<typeof map.connect>|undefined
  let last=NaN

  function release(){
    if(receiver&&packetInflows.get(receiver)===advance)packetInflows.delete(receiver)
    receiver=undefined
    passes?.dispose()
    passes=undefined
  }

  function advance(renderer:WebGPURenderer,t:number){
    const tick=Math.floor(t*hz+1e-7)
    if(last===tick)return
    passes??=map.connect(sheet.stream,receiver)
    if(!(tick>last&&tick-last<=4)){
      last=tick
      map.prime(last/hz,flow)
    }
    while(last<tick){
      last++
      sheet.stream.update(last/hz,flow)
      passes.step(renderer,last)
    }
  }

  return {
    mesh:sheet.mesh,
    impactZ:z,
    get time(){return time},
    drive(pool:InteractionField,{discharge=flow}:{discharge?:number}={}){
      if(disposed)throw Error("Cascade has been disposed")
      if(!Number.isFinite(discharge)||discharge<.25||discharge>1.5)throw RangeError("Invalid discharge")
      if(receiver!==pool||packetInflows.get(pool)!==advance){
        pool.setInflow(0,z,config.width,0)
        release()
        receiver=pool
        packetInflows.set(pool,advance)
        last=Math.floor(pool.time*hz+1e-7)
        map.prime(last/hz,discharge)
      }
      flow=discharge
    },
    update(renderer:WebGPURenderer,t:number,{spray=true,foam=1,discharge=flow}:{spray?:boolean;foam?:number;discharge?:number}={}){
      if(disposed)throw Error("Cascade has been disposed")
      effects.update(t,spray,foam,discharge)
      flow=discharge
      if(receiver&&packetInflows.get(receiver)!==advance)release()
      if(!receiver)advance(renderer,t)
      sheet.update(renderer,t,{discharge})
      time=t
    },
    dispose(){
      if(disposed)return
      disposed=true
      release()
      sheet.dispose()
      effects.dispose()
      map.dispose()
    },
  }
}
