import type { WebGPURenderer } from 'three/webgpu'
import { createHelm, type BoatState, type HelmInput, type Rock } from '../src'

/** Take control without jumping to the origin or clearing the existing wake. */
export function createPilot(route:(t:number)=>BoatState,rocks:readonly Rock[],buoys:readonly Rock[],bounds?:number,maxSpeed?:number){
  let helm:ReturnType<typeof createHelm>|undefined
  const input:HelmInput={throttle:0,rudder:0}
  return {
    input,
    get pose(){return helm?.pose()},
    engage(t:number){
      if(helm)return
      const {x,z,vx,vz}=route(t)
      // Overhangs extend beyond the smaller, submerged flow colliders.
      const chart=[...rocks.map(r=>({...r,radius:r.radius*1.8})),...buoys]
      helm=createHelm({x,z,speed:Math.hypot(vx,vz),heading:Math.atan2(vx,vz)},{rocks:chart,bounds,maxSpeed})
    },
    step(renderer:WebGPURenderer,dt:number){helm?.step(renderer,dt,input)},
  }
}
export type Pilot=ReturnType<typeof createPilot>
