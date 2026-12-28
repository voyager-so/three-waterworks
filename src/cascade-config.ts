import type { WaterLightingOptions } from './lighting.js'

/** +Y up, +Z downstream, x=0 at the middle of the lip, y=0 at the pool.
 * Heights, positions and widths are in metres. Speed is horizontal m/s.
 * Discharge scales the amount of water independently of the ballistic trajectory.
 */
export interface CascadeSettings {
  /** Share with the receiving pool and feeder. */
  lighting?:WaterLightingOptions
  /** Reduce sheet and pool tessellation and particle counts on smaller GPUs. */
  quality?:'low'|'high'
  height:number
  lipZ:number
  width:number
  speed:number
  discharge:number
}

export const CASCADE_DEFAULTS:Readonly<CascadeSettings>=Object.freeze({
  height:9.5,lipZ:-5,width:8,speed:3.6,discharge:1,
})

export function cascadeConfig(options:Partial<CascadeSettings>={}):CascadeSettings {
  if(options.quality!==undefined&&options.quality!=='high'&&options.quality!=='low'){
    throw new RangeError('Expected low or high cascade quality')
  }
  const config={...CASCADE_DEFAULTS,...options}
  const {height,lipZ,width,speed,discharge}=config
  if(![height,lipZ,width,speed,discharge].every(Number.isFinite)||height<=0||width<=0||speed<0||
    discharge<.25||discharge>1.5){
    throw new RangeError('Expected positive cascade dimensions, nonnegative speed and discharge in [0.25,1.5]')
  }
  return config
}

export function impactZ({lipZ,speed,height}:CascadeSettings) {
  return lipZ+speed*Math.sqrt(2*height/9.81)
}
