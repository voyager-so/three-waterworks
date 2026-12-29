import {shoalHeight,type Shoaling} from './shoaling.js'
export {bakeShoaling,type Shoaling} from './shoaling.js'
import type { OceanGridOptions } from './ocean-grid.js'
export type { OceanGridOptions }
import type { HullSections } from './ocean/hull-pressure.js'
export type { HullSections }
import {createPlankton} from './plankton.js'
export {createPlankton}
import {boatAt,type BoatInput} from './fleet.js'
export type { BoatInput }
import type { WaterLightingOptions } from './lighting.js'
export type { WaterLightingOptions, WaterSun, WaterEnvironment } from './lighting.js'
import type { WaterLighting } from './optics.js'
export type { WaterLighting }
import type { WaterLamp } from './lamps.js'
export type { WaterLamp }
import type { Rain } from './rain.js'
export { createRain, type Rain, type RainOptions } from './rain.js'
import { patchFade, shorelineScale, type Shoreline } from './shoreline.js'
export type { Shoreline }
import type { Node, Scene, WebGPURenderer } from 'three/webgpu'
import { assertWaterRenderer, assertWaterScene } from './webgpu.js'
export { assertWaterRenderer, initWaterRenderer } from './webgpu.js'
export { oceanPreset, bluewaterPreset, type WaterLook, type WaterQuality } from './presets.js'
export { createFloat, type FloatOptions, type FloatPontoon, type FloatMotion } from './float.js'
export { createHullContact, type HullContactOptions, type HullContactShape } from './hull-contact.js'
import { cameraFar, cameraPosition, positionGeometry, uniform } from 'three/tsl'
import { createInteractionField, type InteractionStepInputs, type Rock } from './interaction.js'
import { createSurface } from './surface.js'
import { createSpray } from './spray.js'
import { gain, sampleWaves, sampleWavesAt, type WaterStyle } from './waves.js'
export { createInteractionField, sampleWaves, sampleWavesAt }
export type { InteractionField, InteractionFieldOptions, InteractionStepInputs, BoatState, Rock } from './interaction.js'
export type { WaterStyle }
export type { SurfaceSample, WaterSample } from './water-sample.js'

export { bakeWaterline } from './waterline.js'

export interface OceanOptions extends OceanGridOptions {
  /** Open water. Call simulation.follow(renderer, x, z) before stepping to
   * track a world-space target with the mesh and the 64 m interaction field. */
  moving?:boolean
  /** Static obstruction distances, sampled on the same grid as the solver. */
  waterline?:Float32Array
  /** Static depth and refraction atlas. Borrowed from bakeShoaling. */
  shoaling?:Shoaling
  /** Shade the interface from below with Snell refraction. */
  underwater?:boolean
  /** Reflect real submerged geometry at reflectionScale. Requires underwater. */
  internalReflections?:boolean
  /** March a moving cloud volume and match the water horizon to it. */
  volumetricSky?:boolean
  /** Filtered short waves. Defaults on with swell, size ≥193 and mesh density ≥3. */
  windRipples?:boolean
  /** Two gravity-capillary FFT tiles instead of analytic ripple detail. */
  ripples?:boolean
  /** Borrow the optical rings and sheet lighting of a caller-owned rain field. */
  rain?:Rain
  shoreline?: Shoreline
  /** Background ocean amplitude multiplier, in [0,2]. Local disturbances remain active. */
  swellScale?: number
  style?: WaterStyle
  /** Override optics without changing the physical swell. */
  lighting?:WaterLighting|WaterLightingOptions
  /** Leave the sky to the scene. Reflect its environment or background when available. */
  sky?:boolean
  /** Up to eight live point sources, without occlusion. */
  lamps?:readonly WaterLamp[]
  size?: number
  rocks?: readonly Rock[]
  /** Compile one to eight independently swept wake slots. */
  hullCapacity?:number
  /** Replace motor forcing in slot zero with a displacement pressure hull. */
  pressureHull?:HullSections
  sprayCapacity?: number
  /** Disable spray emission and rendering. Local disturbances still run. */
  spray?: boolean
  /** Keep water fragments where this world-space predicate is true. */
  mask?:(position:Node<'vec3'>)=>Node<'bool'>
  /** Carry fresh foam, material motion and entrained air on the GPU. */
  foamHistory?: boolean
  /** Excite a luminous tracer with local surface motion. */
  plankton?:boolean
  /** Disable motorboat droplets while keeping splashes. */
  hullSpray?:boolean
  /** Accept downward droplets from hull drainage callbacks. */
  hullDrainage?:boolean
  /** Adds one mirrored scene pass for reflected scenery. */
  reflections?: boolean
  /** Refract opaque geometry below sea level, using the current viewport. */
  transmission?: boolean
}

/** One scene, one renderer. Call step before rendering. World units are meters. */
export function createOcean(scene: Scene, options: OceanOptions = {}) {
  assertWaterScene(scene)
  const {moving=false,hullCapacity=1,style='reef',swellScale=1,size=257,rocks=[],sprayCapacity=8192}=options
  if(!Object.hasOwn(gain,style))throw RangeError(`Unknown water style=${style}. Expected reef, storm or sunset`)
  if(moving&&(rocks.length||options.waterline||options.shoaling||options.shoreline||options.plankton))
    throw RangeError(`Moving oceans require moving=false when using ${[
      rocks.length&&'rocks',options.waterline&&'waterline',options.shoaling&&'shoaling',
      options.shoreline&&'shoreline',options.plankton&&'plankton',
    ].filter(Boolean).join(', ')} (received moving=true)`)
  const shoaling=swellScale===0?undefined:options.shoaling
  const hullSpray=options.hullSpray??!options.pressureHull
  const shoreline=options.shoreline && {...options.shoreline}
  const time=uniform(0)
  const simulation=createInteractionField({moving,size,style,swellScale,shoaling,hullCapacity,
    pressureHull:options.pressureHull,foamHistory:options.foamHistory})
  if(!moving)simulation.setRocks(rocks,{waterline:options.waterline})
  const plankton=options.plankton?createPlankton(simulation):undefined
  const surface=createSurface(simulation.field,time,{
    style,size,shoaling,hullCapacity,shoreline,swellScale,shoreDistance:moving?undefined:simulation.distance,
    window:simulation.focus?{origin:simulation.origin,focus:simulation.focus}:undefined,
    meshDensity:options.meshDensity,reflectionScale:options.reflectionScale,reflections:options.reflections,
    transmission:options.transmission,underwater:options.underwater,internalReflections:options.internalReflections,
    volumetricSky:options.volumetricSky,windRipples:options.windRipples,ripples:options.ripples,rain:options.rain,
    lighting:options.lighting,environmentScene:options.sky===false?scene:undefined,lamps:options.lamps,mask:options.mask,
    foamHistory:simulation.foamHistory,plankton:plankton?.light,
  })
  const fadeAt=(x:number,z:number)=>{
    const focus=simulation.focus?.value
    return focus?patchFade(x-focus.x,z-focus.y,36,88):patchFade(x,z,36,88,shoreline)
  }
  const background=(x:number,z:number,t:number)=>
    (shoaling?shoalHeight(shoaling,x,z,t,style):sampleWaves(x,z,t,style))*fadeAt(x,z).scale*swellScale
  const elevation=(x:number,z:number)=>background(x,z,time.value)
  const spray=createSpray(time,{style,capacity:sprayCapacity,shore:moving?undefined:simulation.distance,elevation,swellScale,contactHeight:background,lighting:options.lighting,drainage:options.hullDrainage})
  if(options.sky!==false){
    // The mirror clips everything below sea level. A 60 m dome intersects
    // that plane before the distant water fades into atmospheric haze.
    if(options.reflections){
      const radius=cameraFar.mul(.9).min(480)
      surface.sky.material.positionNode=positionGeometry.mul(radius.div(surface.sky.geometry.parameters.radius)).add(cameraPosition)
    }
    scene.add(surface.sky)
  }
  scene.add(surface.water)
  if(options.spray!==false)scene.add(spray.mesh)
  else spray.mesh.visible=false
  let disposed=false,elapsed=0
  function present(renderer:WebGPURenderer,t:number){
    surface.clouds?.update(renderer,t)
    surface.ripples?.update(renderer,t)
    time.value=t
  }
  return {
    simulation,plankton,mesh:surface.water,sky:surface.sky,clouds:surface.clouds,
    /** World-space shading normal for fragment nodes on this water mesh. */
    opticalNormal:surface.opticalNormal as Node<'vec3'>,
    foam:surface.foam,glow:surface.glow,hulls:surface.hulls,spray:spray.mesh,
    get time(){return elapsed},
    /** Base swell only. Does not read the GPU interaction buffer. */
    elevation,
    drip:options.hullDrainage?spray.drip:undefined,
    /** Same swell and beach fade as elevation. Excludes GPU disturbances. */
    sample(x:number,z:number){
      const fade=fadeAt(x,z)
      return (shoaling?.sample??sampleWavesAt)(x,z,time.value,style,fade.scale*swellScale,
        fade.dz*swellScale,fade.dx*swellScale)
    },
    splash(x:number,z:number,strength=1,{disturbance=true}:{disturbance?:boolean}={}){
      if(disposed)throw Error('Ocean disposed')
      if(!disturbance){if(options.spray!==false)spray.splash(x,z,strength);return}
      strength*=shorelineScale(z,shoreline)
      simulation.splash(x,z,strength)
      const center=simulation.origin.value
      if(options.spray!==false&&Math.max(Math.abs(x-center.x),Math.abs(z-center.y))<=32) spray.splash(x,z,Math.min(strength,2))
    },
    step(renderer:WebGPURenderer,dt:number,{boat=null}:InteractionStepInputs={}){
      if(disposed)throw Error('Ocean disposed')
      assertWaterRenderer(renderer)
      simulation.step(renderer,dt,{boat})
      plankton?.step(renderer,Math.min(dt,.05))
      for(let i=0;i<hullCapacity;i++){
        const b=boatAt(boat,i)
        const point=surface.hulls[i].value
        const contact=i===0&&simulation.pressureContact
        if(contact)point.copy(contact)
        else if(b)point.set(b.x,b.z,b.vx,b.vz)
        else point.set(0,0,0,0)
      }
      elapsed+=Math.min(dt,.05)
      present(renderer,elapsed)
      if(options.spray!==false)spray.step(renderer,dt,{boat:hullSpray?boat:null})
    },
    /** Present at an absolute time without stepping the interaction field. */
    update(renderer:WebGPURenderer,t:number,{spray:enabled,foam}:{spray?:boolean;foam?:number}={}){
      if(disposed)throw Error('Ocean disposed')
      assertWaterRenderer(renderer)
      if(!Number.isFinite(t))throw RangeError('Invalid ocean time')
      if(foam!==undefined&&(!Number.isFinite(foam)||foam<0))throw RangeError('Invalid foam amount')
      present(renderer,t)
      if(enabled!==undefined&&options.spray!==false)spray.mesh.visible=enabled
      if(options.hullDrainage)spray.flush()
      if(foam!==undefined)surface.foam.value=foam
    },
    dispose(){
      if(disposed)return
      disposed=true
      spray.dispose()
      surface.dispose()
      plankton?.dispose()
      simulation.dispose()
    }
  }
}
export { createSurf, breakerEdge, breakerLip, breakerProfile, swashFront } from './surf.js'
export { createCascade } from './cascade.js'
export { createFeeder, type FeederOptions, type FeederRock } from './cascade-feeder.js'
export { impactZ, type CascadeSettings } from './cascade-config.js'
export { createRiverField, type RiverField } from './river-field.js'
export { createBackwash, backwashLace } from './backwash.js'
export { createWetness } from './wetness.js'
export { createRiverState, stepRiver, riverTimeStep, type RiverOptions, type RiverState, type RiverStateOptions } from './river-solver.js'
export type { RiverLayout, RiverSource } from './river-layout.js'
export { createRiverSurface, type RiverOptics } from './river-surface.js'
export { createSpindrift, type SpindriftOptions } from './spindrift.js'
export { createRiverSpray } from './river-spray.js'
export { createBluewater, type BluewaterOptions } from './spectral/bluewater.js'
export type { SeaState } from './spectral/bands.js'
export { createSpectralProbe, type ProbeOptions, type SpectralSample } from './spectral/probe.js'
export { createOceanSky, type OceanSkyOptions, type SkyStyle } from './spectral/sky.js'
export { createCaustics } from './caustics.js'
export { createDivePass, type DivePassOptions } from './submerged.js'
export { createHelm, type HelmOptions, type HelmInput, type HelmPose, type HelmStart } from './helm.js'
export { createBasinField, createBasinReference, type BasinOptions, type BasinPressure } from './basin/field.js'
export { createBasinSurface, type BasinOptics } from './basin/surface.js'
export { createCrowns } from './basin/crowns.js'
export {
  sphereBuoyancy, accumulateBuoyancy, type BuoyancyVector, type BuoyancySphere,
  type BuoyancyWater, type BuoyancyOptions, type BuoyancySample, type BuoyancySum,
} from './buoyancy.js'
export { createSlams, type Slam } from './rock-contact.js'
export { createRockSpray, type RockSprayOptions } from './rock-spray.js'
export { createContactMap, type ContactShadeOptions, type WaterOutline } from './contacts.js'
export { createParticleField, type ParticleOptions, type ParticleEllipsoids, type Impactor, type TankBox, type FillBox, type ParticleSolid } from './particles/field.js'
export type { GPUImpactorOptions } from './particles/gpu-body.js'
export type { ParticleReaction } from './particles/reaction.js'
export { createImpactorBody, type ImpactorBodyOptions } from './particles/impactor-body.js'
export { createParticleRenderer, type ParticleRenderOptions } from './particles/renderer.js'
export { createParticleCaustics, type ParticleCausticsOptions } from './particles/caustics.js'
export { downwashFootprint, sampleDownwash, type RotorState, type DownwashFootprint } from './ocean/downwash.js'
export { createRotorSpray, type RotorSprayOptions } from './ocean/rotor-spray.js'
export { createRiverDebris, type RiverProp, type DebrisOptions } from './river-debris.js'
export { impactSpray } from './impact-spray.js'
export { createFloodSpray, type FloodSprayOptions } from './flood-spray.js'
export { createImpactPlumes } from './impact-plumes.js'
export { createRiverQueries, type RiverQueryOptions, type RiverQueryPoint, type RiverSample } from './river-query.js'
export { meshBed, type MeshBedOptions } from './mesh-bed.js'
export {createWheelSpray,type WheelPose,type WheelSprayOptions} from './wheel-spray.js'
export {createRiverDrag,type DragSection,type DragOptions,type DragPose} from './river-drag.js'
export { createInteractionQueries, addInteraction, type InteractionQueryOptions, type InteractionPoint, type InteractionSample } from './interaction-query.js'
export {createHydrostatics,type HydrostaticOptions,type HydrostaticResult} from './hydrostatics.js'
export {bakeCoastalTerrain,type CoastalTerrainOptions} from './coastal-terrain.js'
export {encodeCoastalTerrain,decodeCoastalTerrain,type CoastalTerrain} from './coastal-cache.js'
export {createCoast,type CoastInputs,type CoastOptions,type CoastTerrain} from './coast/index.js'
