import { Color } from 'three/webgpu'
import type { OceanOptions } from './index.js'
import type { BluewaterOptions } from './spectral/bluewater.js'

export type WaterLook='tropical'|'atlantic'|'storm'|'sunset'|'lake'
export type WaterQuality='low'|'medium'|'high'|'ultra'

const oceanLooks={
  tropical:{style:'reef',swellScale:.8},
  atlantic:{style:'storm',swellScale:.68},
  storm:{style:'storm',swellScale:1.25},
  sunset:{style:'sunset',swellScale:.85},
  lake:{style:'reef',swellScale:.12},
} satisfies Record<WaterLook,OceanOptions>

const bluewaterLooks={
  tropical:{sky:'day',windSpeed:7,fetch:50_000},
  atlantic:{sky:'day',windSpeed:12,fetch:160_000},
  gale:{sky:'storm',seaAge:'young',windSpeed:28,fetch:95_000,direction:1.56,seed:7,choppiness:1.27},
  storm:{sky:'storm',seaAge:'young',lowOvercast:true,windSpeed:21,fetch:20_000,direction:1.04,choppiness:1.5},
  sunset:{sky:'sunset',windSpeed:9,fetch:100_000},
  lake:{sky:'day',windSpeed:3,fetch:2_000},
} satisfies Record<WaterLook|'gale',BluewaterOptions>

const oceanQuality={
  low:{meshDensity:1,size:65,reflectionScale:.25,reflections:false,transmission:false,spray:false,sprayCapacity:1,foamHistory:false,windRipples:false,volumetricSky:false},
  medium:{meshDensity:3,size:193,reflectionScale:.25,reflections:false,transmission:false,spray:true,sprayCapacity:4096,foamHistory:false,windRipples:true,volumetricSky:false},
  high:{meshDensity:4,size:257,reflectionScale:.5,reflections:true,transmission:true,spray:true,sprayCapacity:8192,foamHistory:true,windRipples:true,volumetricSky:false},
  ultra:{meshDensity:6,size:385,reflectionScale:.75,reflections:true,transmission:true,spray:true,sprayCapacity:16384,foamHistory:true,windRipples:true,volumetricSky:true},
} satisfies Record<WaterQuality,OceanOptions>

const bluewaterQuality={
  low:{meshDensity:2,size:128,reflectionScale:.25,reflections:false,spray:false,waveShadows:false},
  medium:{meshDensity:4,size:128,reflectionScale:.25,reflections:false,spray:true,waveShadows:false},
  high:{meshDensity:8,size:256,reflectionScale:.5,reflections:true,spray:true,waveShadows:false},
  ultra:{meshDensity:10,size:512,reflectionScale:.75,reflections:true,spray:true,waveShadows:true},
} satisfies Record<WaterQuality,BluewaterOptions>

function lakeLighting(deepColor:Color){
  return {deepColor,scattering:new Color(.057,.18,.091)}
}

/** Get fresh options. Spread explicit settings afterwards to override a look or tier. */
export function oceanPreset(look:WaterLook='tropical',quality:WaterQuality='high'):OceanOptions{
  if(!Object.hasOwn(oceanLooks,look))throw RangeError(`Unknown water look=${look}. Expected tropical, atlantic, storm, sunset or lake`)
  if(!Object.hasOwn(oceanQuality,quality))throw RangeError(`Unknown water quality=${quality}. Expected low, medium, high or ultra`)
  return {...oceanLooks[look],...oceanQuality[quality],...(look==='lake'?{lighting:lakeLighting(new Color(.034,.051,.008))}:{})}
}

export function bluewaterPreset(look:WaterLook|'gale'='atlantic',quality:WaterQuality='high'):BluewaterOptions{
  if(!Object.hasOwn(bluewaterLooks,look))throw RangeError(`Unknown water look=${look}. Expected tropical, atlantic, storm, gale, sunset or lake`)
  if(!Object.hasOwn(bluewaterQuality,quality))throw RangeError(`Unknown water quality=${quality}. Expected low, medium, high or ultra`)
  const options={...bluewaterLooks[look],...bluewaterQuality[quality]}
  if(look==='gale'){
    const high=quality==='high'||quality==='ultra'
    return {...options,swell:{direction:.74,windSpeed:23,fetch:405_000},
      stormFront:high,waveShadows:high,breakingWaves:high}
  }
  if(look==='storm')return {...options,swell:{direction:-.45,windSpeed:8,fetch:95_000}}
  if(look==='tropical')return {...options,lighting:{
    deepColor:new Color(.004,.037,.06),scattering:new Color(.03,.51,.37),absorption:new Color(1.28,.39,.31),
  }}
  if(look==='lake')return {...options,lighting:lakeLighting(new Color(.015,.051,.027))}
  return options
}
