import {
  BackSide, Color, DataTexture, FloatType, GLSL3, Mesh, PlaneGeometry, RedFormat,
  ShaderMaterial, SphereGeometry, Vector3, Vector4, type Scene,
} from 'three'
import {createDetail} from './detail.js'
import {gain,sampleWavesAt,SUN,type WaterStyle} from '../waves.js'
import type {WaterLook,WaterQuality} from '../presets.js'
import {skyFragment,skyVertex,swellFade,swellRadius,waterFragment,waterVertex} from './shaders.js'

export {detectWaterCapabilities,type WaterBackend,type WaterCapabilities} from './capabilities.js'
export type {WaterLook,WaterQuality,WaterStyle}

export interface WebGLTerrain {
  /** World-space bed elevations in metres, X fastest, including both bounds. */
  heights:Float32Array
  width:number
  height:number
  bounds:readonly [minX:number,minZ:number,maxX:number,maxZ:number]
}

export interface WebGLOceanOptions {
  style?:WaterStyle
  /** Background wave amplitude multiplier in [0,2]. */
  swellScale?:number
  /** Whole cells per metre in the central 64 m square. */
  meshDensity?:number
  sky?:boolean
  windRipples?:boolean
  lighting?:{deepColor?:Color;shallowColor?:Color;foam?:number}
  /** Bed elevation for shore foam and water colour. */
  terrain?:WebGLTerrain
  /** Water depth outside the terrain bounds, or on the open ocean. */
  bedDepth?:number
}

const looks={
  tropical:{style:'reef',swellScale:.8},
  atlantic:{style:'storm',swellScale:.68},
  storm:{style:'storm',swellScale:1.25},
  sunset:{style:'sunset',swellScale:.85},
  lake:{style:'reef',swellScale:.12,windRipples:false},
} satisfies Record<WaterLook,WebGLOceanOptions>
const densities={low:1,medium:2,high:3,ultra:4} satisfies Record<WaterQuality,number>

export function oceanPreset(look:WaterLook='tropical',quality:WaterQuality='high'):WebGLOceanOptions{
  if(!Object.hasOwn(looks,look))throw RangeError(`Unknown water look=${look}. Expected tropical, atlantic, storm, sunset or lake`)
  if(!Object.hasOwn(densities,quality))throw RangeError(`Unknown water quality=${quality}. Expected low, medium, high or ultra`)
  return {windRipples:quality==='high'||quality==='ultra',...looks[look],meshDensity:densities[quality],...(look==='lake'?{
    lighting:{deepColor:new Color(.023,.064,.035),shallowColor:new Color(.13,.20,.069)},
  }:{})}
}

const palette={
  reef:{zenith:0x4b8ed0,horizon:0xc0dce4,light:0xe5e3da,dark:0x7895a6,
    key:[.53,.42,.29],cover:.23,deep:[.003,.065,.123],shallow:[.047,.49,.40],ripple:.81},
  storm:{zenith:0x4a576b,horizon:0x859699,light:0x8e9698,dark:0x262e3c,
    key:[.15,.17,.16],cover:.52,deep:[.003,.032,.057],shallow:[.14,.26,.23],ripple:1.18},
  sunset:{zenith:0x3c5287,horizon:0xd28d62,light:0xc28c7d,dark:0x594964,
    key:[1.06,.39,.14],cover:.29,deep:[.008,.026,.055],shallow:[.17,.29,.24],ripple:.88},
} as const

// A single world-space lattice has no moving tile edge, recentering or cracks.
// Keep metres resolved around the play area and stretch towards the horizon.
function oceanGeometry(density:number){
  const near=swellRadius*density
  const axis=Array.from({length:near*2+1},(_,i)=>(i-near)/density)
  let reach=swellRadius,step=1/density
  while(reach<4096){
    step*=1.23
    reach+=step
    axis.push(reach)
    axis.unshift(-reach)
  }
  const geometry=new PlaneGeometry(1,1,axis.length-1,axis.length-1)
  const position=geometry.getAttribute('position')
  for(let j=0;j<axis.length;j++)for(let i=0;i<axis.length;i++)
    position.setXYZ(j*axis.length+i,axis[i],0,axis[j])
  return geometry
}

function terrainTexture(terrain?:WebGLTerrain){
  if(!terrain)return {texture:null,bounds:new Vector4()}
  const {width,height,heights,bounds:[x,z,endX,endZ]}=terrain
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||width>2048||height>2048||
    heights.length!==width*height||!heights.every(Number.isFinite)||
    ![x,z,endX,endZ].every(Number.isFinite)||endX<=x||endZ<=z)
    throw RangeError(`Invalid WebGL terrain height grid width=${width}, height=${height}, heights.length=${heights.length}, bounds=[${terrain.bounds}]. Expected integers in [2,2048], width × height finite values and increasing finite bounds`)
  const texture=new DataTexture(heights.slice(),width,height,RedFormat,FloatType)
  texture.needsUpdate=true
  return {texture,bounds:new Vector4(x,z,1/(endX-x),1/(endZ-z))}
}

/** Analytic ocean for Three.js WebGLRenderer. metres, seconds, +Y up. */
export function createOcean(scene:Scene,{
  style='reef',swellScale=1,meshDensity=3,sky=true,windRipples=true,lighting,terrain,bedDepth=40,
}:WebGLOceanOptions={}){
  if(!Object.hasOwn(palette,style))throw RangeError(`Unknown water style=${style}. Expected reef, storm or sunset`)
  if(!Number.isFinite(swellScale)||swellScale<0||swellScale>2)throw RangeError(`swellScale=${swellScale} must be in [0,2]`)
  if(!Number.isInteger(meshDensity)||meshDensity<1||meshDensity>12)throw RangeError(`meshDensity=${meshDensity} must be an integer in [1,12]`)
  if(!Number.isFinite(bedDepth)||bedDepth<=0)throw RangeError(`bedDepth=${bedDepth} must be finite and > 0`)
  const lightFoam=lighting?.foam??1
  if(!Number.isFinite(lightFoam)||lightFoam<0)throw RangeError(`lighting.foam=${lightFoam} must be finite and >= 0`)
  const bed=terrainTexture(terrain)
  const look=palette[style]
  const detail=windRipples?createDetail():[]
  const clock={value:0},foam={value:lightFoam}
  const atmosphere={
    zenith:{value:new Color(look.zenith)},horizon:{value:new Color(look.horizon)},
    cloudLight:{value:new Color(look.light)},cloudDark:{value:new Color(look.dark)},
    sun:{value:new Vector3(...SUN[style]).normalize()},key:{value:new Vector3(...look.key)},
    cloudCover:{value:look.cover},
  }
  const mesh=new Mesh(oceanGeometry(meshDensity),new ShaderMaterial({
    glslVersion:GLSL3,vertexShader:waterVertex,fragmentShader:waterFragment,
    uniforms:{
      ...atmosphere,clock,amplitude:{value:swellScale*gain[style]},foamAmount:foam,bedDepth:{value:bedDepth},
      deepColor:{value:lighting?.deepColor??new Color(...look.deep)},
      shallowColor:{value:lighting?.shallowColor??(lighting?.deepColor??new Color(...look.shallow))},
      longPatch:{value:detail[0]??null},shortPatch:{value:detail[1]??null},
      rippleAmount:{value:windRipples?look.ripple:0},bed:{value:bed.texture},
      hasBed:{value:!!bed.texture},bounds:{value:bed.bounds},
    },
  }))
  mesh.name='WebGL ocean'
  mesh.frustumCulled=false
  scene.add(mesh)
  const dome=sky?new Mesh(new SphereGeometry(1,32,16),new ShaderMaterial({
    glslVersion:GLSL3,vertexShader:skyVertex,fragmentShader:skyFragment,uniforms:atmosphere,
    side:BackSide,depthTest:false,depthWrite:false,
  })):undefined
  if(dome){
    dome.name='WebGL ocean sky'
    dome.frustumCulled=false
    dome.renderOrder=-1000
    scene.add(dome)
  }

  let disposed=false
  function sample(x:number,z:number){
    const distance=Math.hypot(x,z)
    const edge=Math.max(0,Math.min(1,(distance-swellRadius)/swellFade))
    const fade=1-edge*edge*(3-2*edge)
    const gradient=(-6/swellFade)*edge*(1-edge)/Math.max(distance,1)
    return sampleWavesAt(x,z,clock.value,style,swellScale*fade,
      z*gradient*swellScale,x*gradient*swellScale)
  }
  return {
    mesh,sky:dome,sample,
    elevation:(x:number,z:number)=>sample(x,z).height,
    get time(){return clock.value},
    update(time:number,options:{foam?:number}={}){
      if(disposed)throw Error('Ocean disposed')
      if(!Number.isFinite(time))throw RangeError('Invalid ocean time')
      if(options.foam!==undefined&&(!Number.isFinite(options.foam)||options.foam<0))
        throw RangeError('Invalid foam amount')
      clock.value=time
      if(options.foam!==undefined)foam.value=options.foam*lightFoam
    },
    dispose(){
      if(disposed)return
      disposed=true
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.material.dispose()
      bed.texture?.dispose()
      for(const tile of detail)tile.dispose()
      if(dome){
        dome.removeFromParent()
        dome.geometry.dispose()
        dome.material.dispose()
      }
    },
  }
}
