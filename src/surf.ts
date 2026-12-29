import type {WaterLightingOptions} from './lighting.js'
import type { WebGPURenderer, Scene } from 'three/webgpu'
import { surfPool } from './surf-pool.js'
import { createBreaker } from './breaker.js'
import { createSurfEffects } from './surf-effects.js'
export { breakerEdge, breakerLip, breakerProfile, BREAKER_PERIOD, BREAKER_EXTENT } from './breaker-profile.js'
export { swashFront } from './swash.js'

/** World-space preset for a beach running along X with sand y=.16*(z-6).
 * The caller owns the sloping ground and ocean. Time is absolute, in seconds.
 * Rendering a chosen phase never advances the patch solver or replays frames. */
export function createSurf(scene:Scene,{lighting,quality='high'}:{lighting?:WaterLightingOptions;quality?:'low'|'medium'|'high'|'ultra'}={}){
  const high=quality==='high'||quality==='ultra'
  const pool=surfPool()
  const wave=createBreaker(scene,lighting,high,pool)
  const effects=createSurfEffects(scene,lighting,high,pool,wave)
  let disposed=false,time=0
  return {
    mesh:wave.mesh,foam:wave.foam,shoreline:pool.shoreline,
    get time(){return time},
    update(renderer:WebGPURenderer,t:number,{spray=true,foam=1,swellTime=t}:{spray?:boolean;foam?:number;swellTime?:number}={}){
      if(disposed)throw new Error('Surf has been disposed')
      if(!Number.isFinite(t)||!Number.isFinite(foam)) throw new RangeError('Expected finite surf parameters')
      foam*=lighting?.foam??1
      wave.update(t,foam,swellTime,renderer)
      pool.update(renderer,t,swellTime,foam)
      effects.update(t,spray,Math.max(0,foam),swellTime)
      time=t
    },
    dispose(){
      if(disposed)return
      disposed=true
      effects.dispose()
      wave.dispose()
      pool.dispose()
    }
  }
}
