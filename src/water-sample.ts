import type { BuoyancyVector } from './buoyancy.js'

/** World-space height in metres and velocity in metres per second. */
export interface WaterSample {
  height:number
  velocity:BuoyancyVector
  normal?:BuoyancyVector
  foam?:number
  depth?:number
}

/** A sample with an upward unit normal. */
export interface SurfaceSample extends WaterSample {
  normal:BuoyancyVector
}
