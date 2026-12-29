import type {WaterLightingOptions} from './lighting.js'
import type { WebGPURenderer, Scene } from 'three/webgpu'
import { createBreaker } from './breaker.js'
import { createSurfEffects } from './surf-effects.js'
export { breakerLip, breakerProfile, BREAKER_PERIOD, BREAKER_EXTENT } from './breaker-profile.js'
export { swashFront } from './swash.js'

/** World-space preset for a beach running along X with sand y=.16*(z-6).
 * The caller owns the sloping ground and ocean. Time is absolute, in seconds.
 * Rendering a chosen phase never advances the patch solver or replays frames. */
export function createSurf(scene:Scene,{lighting,quality='high'}:{lighting?:WaterLightingOptions;quality?:'low'|'medium'|'high'|'ultra'}={}){
  const high=quality==='high'||quality==='ultra'
  const wave=createBreaker(scene,lighting,high)
  const effects=createSurfEffects(scene,lighting,high)
  let disposed=false,time=0
  return {
    mesh:wave.mesh,foam:wave.foam,
    get time(){return time},
    update(_renderer:WebGPURenderer,t:number,{spray=true,foam=1,swellTime=t}:{spray?:boolean;foam?:number;swellTime?:number}={}){
      if(disposed)throw new Error('Surf has been disposed')
      if(!Number.isFinite(t)||!Number.isFinite(foam)) throw new RangeError('Expected finite surf parameters')
      foam*=lighting?.foam??1
      wave.update(t,foam,swellTime)
      effects.update(t,spray,Math.max(0,foam),swellTime)
      time=t
    },
    dispose(){
      if(disposed)return
      disposed=true
      effects.dispose()
      wave.dispose()
    }
  }
}
