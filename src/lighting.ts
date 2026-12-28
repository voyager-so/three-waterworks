import {
  Color, Vector3, type CubeTexture, type DirectionalLight, type MeshBasicNodeMaterial, type Node, type Scene, type Texture,
} from 'three/webgpu'
import {
  Fn, backgroundIntensity, backgroundRotation, cameraPosition, cubeTexture, equirectUV, float, materialEnvIntensity, materialEnvRotation,
  pmremTexture, positionWorld, texture, uniform, vec3,
} from 'three/tsl'

/** Borrowed, world-space light. Direction points from water toward the source. */
export interface WaterSun {
  /** Nonzero, need not be normalized. */
  direction:Vector3
  /** Linear radiance at unit intensity. Defaults to white. */
  color?:Color
  /** Nonnegative multiplier. Defaults to one. */
  intensity?:number
}

/** Linear radiance for a unit world ray. A plain 2D texture is equirectangular. */
export type WaterEnvironment=Texture | ((direction:Node<'vec3'>)=>Node<'vec3'>)

/** Share one object across surfaces. Mutate scalar fields and the supplied colors,
 * vectors or light before rendering. Texture and node selection is structural. */
export interface WaterLightingOptions {
  /** World-space sun or a Three light and its target. Overrides local sun options. */
  sun?:WaterSun|DirectionalLight
  /** Borrowed equirectangular, cube or PMREM texture, or a TSL sampler. */
  environment?:WaterEnvironment
  /** Linear body color in optically deep water. */
  deepColor?:Color
  /** Linear shelf tint near the origin in createOcean. Defaults to deepColor, then the preset. */
  shallowColor?:Color
  /** Linear color of light scattered through crests or the water column. */
  scattering?:Color
  /** RGB extinction coefficients per metre on paths with known thickness. */
  absorption?:Color
  /** Nonnegative multiplier on local foam controls. Defaults to one. */
  foam?:number
  /** Additional specular slope width and PMREM roughness, 0 to 1. Defaults to zero. */
  roughness?:number
}

export function sunDirection(source:WaterSun|DirectionalLight,out=new Vector3(),target=new Vector3()){
  if('direction' in source)out.copy(source.direction)
  else source.getWorldPosition(out).sub(source.target.getWorldPosition(target))
  const length=out.length()
  if(!(length>0&&Number.isFinite(length)))throw RangeError('Invalid water sun direction')
  return out.divideScalar(length)
}

function scalar(value:number,name:string,max=Infinity){
  if(!Number.isFinite(value)||value<0||value>max)throw RangeError('Invalid water '+name)
  return value
}

function live(options:WaterLightingOptions){
  const direction=new Vector3(),target=new Vector3(),radiance=new Color()
  // Copy both values. A weather change or another system disposing its
  // sky must never write through to the caller's light or vector.
  const readSun=()=>sunDirection(options.sun!,direction,target)
  function readKey(){
    const {color,intensity=1}=options.sun!
    if(color)radiance.copy(color)
    else radiance.setRGB(1,1,1)
    return radiance.multiplyScalar(scalar(intensity,'sun intensity'))
  }
  const foam=()=>scalar(options.foam??1,'foam')
  const roughness=()=>scalar(options.roughness??0,'roughness',1)
  return {
    sun:options.sun?uniform(readSun()).onRenderUpdate(readSun):undefined,
    key:options.sun?uniform(readKey()).onRenderUpdate(readKey):undefined,
    deep:options.deepColor&&uniform(options.deepColor),
    shallow:options.shallowColor&&uniform(options.shallowColor),
    scatter:options.scattering&&uniform(options.scattering),
    absorption:options.absorption&&uniform(options.absorption),
    foam:uniform(foam()).onRenderUpdate(foam),
    roughness:uniform(roughness()).onRenderUpdate(roughness),
  }
}

const bindings=new WeakMap<WaterLightingOptions,ReturnType<typeof live>>()
export function bindLighting(options?:WaterLightingOptions){
  if(!options)return undefined
  let nodes=bindings.get(options)
  if(!nodes)bindings.set(options,nodes=live(options))
  return nodes
}

// Metres in the wave geometry and in the spectral horizon trace use the
// same medium. The caller's live colours override both defaults together
// or independently, without changing the preset sky or bed lighting.
export function crestMedium(options?:WaterLightingOptions){
  const live=bindLighting(options)
  return {
    extinction:live?.absorption?.rgb??vec3(1.28,.39,.31),
    scattering:live?.scatter?.rgb??vec3(.03,.51,.37),
  }
}

/** Scene fog runs in NodeMaterial.setupOutput, after all the water layers.
 * Suppress the built-in distance blend when that stage is present. */
export const presetHaze=Fn(builder=>float((builder as {fogNode?:Node}).fogNode?0:1))

export function environment(options?:WaterLightingOptions,scene?:Scene){
  const source=options?.environment??scene?.environment??scene?.background
  if(!source||typeof source==='function')return source??undefined
  if('isColor' in source){
    const rgb=uniform(source)
    return ()=>rgb.rgb
  }
  const background=!options?.environment&&!scene?.environment
  const rotation=background?backgroundRotation:materialEnvRotation
  const intensity=background?backgroundIntensity:materialEnvIntensity
  const roughness=bindLighting(options)?.roughness??float(0)
  return (ray:Node<'vec3'>)=>{
    const dir=rotation.mul(ray).xyz
    const rgb=source.isPMREMTexture?pmremTexture(source,background?dir:ray,roughness)
      :'isCubeTexture' in source?cubeTexture(source as CubeTexture,dir).rgb
      :texture(source,equirectUV(dir)).rgb
    return rgb.mul(intensity)
  }
}

// A broad forward peak for unresolved drops. Modulate radiance instead
// of opacity so a backlit veil keeps the background visible.
export function lightDroplets(material:MeshBasicNodeMaterial,options:WaterLightingOptions|undefined,
    direction:Node<'vec3'>,key:Node<'vec3'>=vec3(1),fill=.36){
  const live=bindLighting(options)
  const forward=positionWorld.sub(cameraPosition).normalize().dot(live?.sun??direction).saturate()
  const phase=forward.pow(6).mul(1.35).add(.46)
  const base=material.colorNode??uniform(material.color).rgb
  material.colorNode=(live?.key?.rgb??key).mul(phase).add(fill).mul(base as Node<'vec3'>)
}

/** Diffuse air and spray keep a small ambient component in shadow. */
export function lightSpray(material:MeshBasicNodeMaterial,options?:WaterLightingOptions){
  const key=bindLighting(options)?.key
  if(!key)return
  const base=material.colorNode??uniform(material.color).rgb
  material.colorNode=key.rgb.mul(.7).add(.3).mul(base as Node<'vec3'>)
}
