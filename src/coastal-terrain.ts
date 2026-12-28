import type {Object3D} from 'three/webgpu'
import {meshBed} from './mesh-bed.js'
import {bakeShoaling,N} from './shoaling.js'
import {distanceFromMask} from './waterline.js'

export interface CoastalTerrainOptions {
  /** Number of solver samples per edge, including both endpoints. Default 257. */
  size?:number
  /** Positive water depth in metres where the scene has no triangles. Default 40. */
  fallbackDepth?:number
  /** Discard terrain above this world elevation before rasterization. */
  ceiling?:number
  /** Include every triangle touching the cell, including vertical walls. */
  conservative?:boolean
}

/** Open terrain under a stationary sea at world Y=0. The caller owns the bake
 * and can share it between oceans. Use bakeWaterline for hollow overhangs. */
export function bakeCoastalTerrain(root:Object3D,{
  size=257,fallbackDepth=40,ceiling,conservative=false,
}:CoastalTerrainOptions={}){
  if(!Number.isInteger(size)||size<32||size>1024)throw RangeError(`Coastal grid size=${size} must be an integer in [32,1024]`)
  if(!Number.isFinite(Math.fround(fallbackDepth))||Math.fround(fallbackDepth)<=0)
    throw RangeError(`fallbackDepth=${fallbackDepth} must be a finite positive float32 depth`)
  const raster=(n:number)=>meshBed(root,{
    width:n,height:n,dx:64/(n-1),fallback:-fallbackDepth,conservative,
    // Accept the positive half of the same roundoff interval before
    // clipping. Otherwise a sea-level ceiling cuts a rotated beach in two.
    ceiling:ceiling===0?-dryLevel:ceiling,
  })
  // A 90° rotation can leave a sea-level plane a few femtometres below
  // zero. Keep uncovered samples wet even with a very shallow fallback.
  const dryLevel=-Math.min(1e-10,Math.fround(fallbackDepth)/2)
  const bed=raster(size)
  const dry=Uint8Array.from(bed,h=>h>=dryLevel?1:0)
  const waterline=distanceFromMask(dry,size)
  // At 129/257/385/... every second, third, etc. centre lands exactly on
  // a phase-grid sample. Never interpolate across the edge of an island.
  // Conservative cells have different extents even on aligned grids.
  const shared=size===N||(!conservative&&(size-1)%(N-1)===0)
  const map=shared?bed:raster(N)
  const n=shared?size:N
  const index=(x:number)=>Math.round((x+32)*(n-1)/64)
  const shoaling=bakeShoaling((x,z)=>{
    const h=map[index(x)+index(z)*n]
    return h>=dryLevel?0:-h
  })
  return {size,waterline,shoaling,dispose:()=>shoaling.dispose()}
}
