import {
  createContext, createElement, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode,
} from 'react'
import { useFrame, useThree, type RootState } from '@react-three/fiber'
import { Group, WebGPURenderer, type Object3D, type Scene } from 'three/webgpu'
import {
  assertWaterRenderer, bluewaterPreset, createBluewater, createCoast, createFloat, createOcean,
  createRiverField, createRiverState, createRiverSurface, createSpectralProbe, initWaterRenderer, oceanPreset,
  type BluewaterOptions, type BoatInput, type CoastOptions, type CoastTerrain, type FloatOptions, type OceanOptions, type RiverOptics,
  type RiverOptions, type RiverState, type WaterLightingOptions, type WaterLook, type WaterQuality,
} from '../index.js'
import { RIVER_DEFAULTS } from '../river-solver.js'

interface WaterRendererProps {
  canvas:EventTarget
  alpha?:boolean
  antialias?:boolean
  powerPreference?:WebGLPowerPreference
}

/** Pass directly to Canvas gl, or wrap it in an async factory to configure the renderer. */
export async function createWaterRenderer({canvas,alpha,antialias,powerPreference}:WaterRendererProps){
  const renderer=new WebGPURenderer({canvas:canvas as HTMLCanvasElement|OffscreenCanvas,alpha,antialias,
    powerPreference:powerPreference==='default'?undefined:powerPreference})
  try{return await initWaterRenderer(renderer)}
  catch(error){await renderer.dispose();throw error}
}

const Lighting=createContext<WaterLightingOptions|undefined>(undefined)

export function WaterLightingProvider({lighting,children}:{lighting:WaterLightingOptions;children?:ReactNode}){
  return createElement(Lighting.Provider,{value:lighting},children)
}

type WaterSystems={
  ocean:ReturnType<typeof createOcean>
  bluewater:ReturnType<typeof createBluewater>
  coast:ReturnType<typeof createCoast>
  river:ReturnType<typeof createRiverSurface> & {field:ReturnType<typeof createRiverField>}
}
export type WaterKind=keyof WaterSystems
export type WaterContextValue={
  [Kind in WaterKind]:{kind:Kind;water:WaterSystems[Kind];lighting:WaterLightingOptions|undefined}
}[WaterKind]

const WaterContext=createContext<WaterContextValue|null|undefined>(undefined)

/** The nearest mounted water, or null while it initializes or outside a water component. */
export function useWater():WaterContextValue|null
export function useWater<Kind extends WaterKind>(kind:Kind):WaterSystems[Kind]|null
export function useWater(kind?:WaterKind){
  const context=useContext(WaterContext)
  return kind===undefined?context??null:context?.kind===kind?context.water:null
}

type Mounted<Water>={water:Water;renderer:WebGPURenderer}

// Negative priorities leave rendering with Fiber. Controls at -1 run first.
const waterPriority=-.5
const floatPriority=-.25

function useSystem<Water extends {dispose():void}>(
  make:(scene:Scene)=>Water,
  frame:(water:Water,renderer:WebGPURenderer,state:RootState,dt:number)=>void,
){
  const scene=useThree(state=>state.scene)
  const gl=useThree(state=>state.gl)
  const invalidate=useThree(state=>state.invalidate)
  const current=useRef<Mounted<Water>|null>(null)
  const [water,setWater]=useState<Water|null>(null)
  const [failure,setFailure]=useState<{error:unknown}|null>(null)
  useLayoutEffect(()=>{
    let active=true
    setWater(null)
    setFailure(null)
    const attach=(renderer:WebGPURenderer)=>{
      if(!active)return
      const water=make(scene)
      current.current={water,renderer}
      setWater(water)
      invalidate()
    }
    const fail=(error:unknown)=>{if(active)setFailure({error})}
    if(gl instanceof WebGPURenderer&&gl.hasInitialized()){
      try{assertWaterRenderer(gl);attach(gl)}catch(error){fail(error)}
    }else{
      void initWaterRenderer(gl).then(attach).catch(fail)
    }
    return ()=>{
      active=false
      const owned=current.current
      current.current=null
      owned?.water.dispose()
    }
  },[gl,scene,make,invalidate])
  useFrame((state,dt)=>{
    const mounted=current.current
    if(mounted)frame(mounted.water,mounted.renderer,state,Math.min(dt,.05))
  },waterPriority)
  if(failure)throw failure.error
  return water
}

type StyledProps={look?:WaterLook;quality?:WaterQuality;children?:ReactNode}
export type OceanProps=StyledProps & {options?:OceanOptions;boat?:BoatInput|(()=>BoatInput)}

export function Ocean({look,quality,options,boat=null,children}:OceanProps){
  const shared=useContext(Lighting)
  const settings=useMemo(()=>{
    const preset=look||quality?oceanPreset(look,quality):undefined
    return {...preset,...options,lighting:shared??options?.lighting??preset?.lighting}
  },[shared,options,look,quality])
  const make=useMemo(()=>(scene:Scene)=>createOcean(scene,settings),[settings])
  const water=useSystem(make,(water,renderer,_state,dt)=>{
    water.step(renderer,dt,{boat:typeof boat==='function'?boat():boat})
  })
  const lighting=typeof settings.lighting==='string'?undefined:settings.lighting
  return createElement(WaterContext.Provider,{value:water&&{kind:'ocean',water,lighting}},children)
}

export type BluewaterProps=StyledProps & {options?:BluewaterOptions;boat?:BoatInput|(()=>BoatInput)}

export function Bluewater({look,quality,options,boat=null,children}:BluewaterProps){
  const shared=useContext(Lighting)
  const settings=useMemo(()=>{
    const preset=look||quality?bluewaterPreset(look,quality):undefined
    return {...preset,...options,lighting:shared??options?.lighting??preset?.lighting}
  },[shared,options,look,quality])
  const make=useMemo(()=>(scene:Scene)=>createBluewater(scene,settings),[settings])
  const water=useSystem(make,(water,renderer,{camera},dt)=>{
    settings.interaction?.step(renderer,dt,{boat:typeof boat==='function'?boat():boat})
    water.update(renderer,water.time+dt)
    water.prepare(renderer,camera)
  })
  return createElement(WaterContext.Provider,{value:water&&{kind:'bluewater',water,lighting:settings.lighting}},children)
}

export interface CoastProps {
  terrain:CoastTerrain
  quality?:CoastOptions['quality']
  options?:Omit<CoastOptions,'quality'>
  children?:ReactNode
}

export function Coast({terrain,quality,options,children}:CoastProps){
  const lighting=useContext(Lighting)??options?.lighting
  const make=useMemo(()=>(scene:Scene)=>createCoast(scene,terrain,{...options,quality,lighting}),
    [terrain,quality,options,lighting])
  const water=useSystem(make,(water,renderer,_state,dt)=>water.step(renderer,dt))
  return createElement(WaterContext.Provider,{value:water&&{kind:'coast',water,lighting}},children)
}

export interface RiverProps {
  initial?:RiverState
  simulation?:Partial<RiverOptions>
  options?:RiverOptics
  children?:ReactNode
}

export function River({initial,simulation,options,children}:RiverProps){
  const shared=useContext(Lighting)
  const lighting=shared??options?.lighting
  const make=useMemo(()=>(scene:Scene)=>{
    const grid={...RIVER_DEFAULTS,...simulation}
    const start=initial??createRiverState(new Float32Array(grid.width*grid.height).fill(-.4),0,{velocityZ:.8})
    const field=createRiverField(start,grid)
    try{
      const surface=createRiverSurface(scene,field,{...options,lighting})
      return {mesh:surface.mesh,foam:surface.foam,update:surface.update,field,get time(){return surface.time},dispose(){
        surface.dispose()
        field.dispose()
      }}
    }catch(error){field.dispose();throw error}
  },[initial,simulation,options,lighting])
  const water=useSystem(make,(water,renderer,_state,dt)=>{
    water.field.step(renderer,dt)
    water.update(renderer,water.field.time)
  })
  return createElement(WaterContext.Provider,{value:water&&{kind:'river',water,lighting}},children)
}

export interface FloatProps {
  /** A caller-owned mesh or GLTF scene. Omit to use the wrapper's group and its children. */
  object?:Object3D
  position?:[number,number,number]
  options?:Omit<FloatOptions,'mask'>
  children?:ReactNode
}

// Rank the spectrum once per sea, even with several floating children.
const probes=new WeakMap<WaterSystems['bluewater'],ReturnType<typeof createSpectralProbe>>()
function bluewaterSample(sea:WaterSystems['bluewater']){
  let probe=probes.get(sea)
  if(!probe){
    probe=createSpectralProbe(sea.waves.bands.map(band=>band.spectrum),{maxModes:512})
    probes.set(sea,probe)
  }
  return (x:number,z:number)=>probe.sample(x,z,sea.time)
}

/** A built-in body driven by the nearest Ocean or Bluewater. */
export function Float({object,position,options,children}:FloatProps){
  const context=useContext(WaterContext)
  const blue=context?.kind==='bluewater'?context.water:undefined
  const spectral=useMemo(()=>blue&&bluewaterSample(blue),[blue])
  const sample=context?.kind==='ocean'?context.water.sample:spectral
  if(context===undefined||context&&!sample)throw Error('Float requires an Ocean or Bluewater parent')
  const group=useRef<Group|null>(null)
  const body=useRef<ReturnType<typeof createFloat>|null>(null)
  useLayoutEffect(()=>{
    if(!sample||!group.current)return
    body.current=createFloat(object??group.current,options)
    return ()=>{body.current=null}
  },[sample,object,options])
  useFrame((_state,dt)=>{if(sample)body.current?.step(dt,sample)},floatPriority)
  return createElement('group',{ref:group,position},object?createElement('primitive',{object}):children)
}
