import { waveVisibility } from './horizon.js'
import { checkOceanGrid, type OceanGridOptions } from '../ocean-grid.js'
import {
  DoubleSide, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3, type Camera, type Node, type Scene, type WebGPURenderer,
} from 'three/webgpu'
import {
  cameraPosition, float, positionGeometry, positionWorld, reflect, texture,
  uniform, varying, vec2, vec3, vec4, wgsl, wgslFn,
} from 'three/tsl'
import { foamLightWGSL, frothTexture, wakeFrothWGSL } from './froth.js'
import { lace, whitecapWind } from './whitecaps.js'
import { glintFilter, glintMoments, slopeLoss, waterSpecular } from './glints.js'
import { createVesselReflection } from './reflection.js'
import type { InteractionField } from '../interaction.js'
import { localDisturbance } from './local.js'
import { createSpindrift } from './drift.js'
import {bindLighting,crestMedium,environment,presetHaze,type WaterLightingOptions} from '../lighting.js'
import { filteredOceanSky, type SkyStyle } from './sky.js'
import { createWaveBands, type SeaState } from './bands.js'
import { assertWaterRenderer, assertWaterScene } from '../webgpu.js'

// A camera-following lattice. Quantized shifts confine changes in the dense
// central region to the boundary, and the outer spacing expands to the horizon.
function offshoreGrid(density:number){
  const geo=new PlaneGeometry(64,64,64*density,64*density).rotateX(-Math.PI/2)
  const p=geo.attributes.position
  const stretch=(x:number)=>x+Math.sign(x)*675*Math.pow(Math.max(0,Math.abs(x)-13)/19,5)
  for(let i=0;i<p.count;i++)p.setXYZ(i,stretch(p.getX(i)),0,stretch(p.getZ(i)))
  return geo
}

// Work in material space so short waves and wind streaks ride the swell.
// Return slope and the two GGX widths together for all lighting paths.
const gloss=wgslFn(`fn oceanSlope(uv:vec2f,a:vec4f,b:vec4f,c:vec4f,local:vec4f,loss:vec4f,fine:vec2f,fineLoss:vec2f,
    floorVariance:f32,wind:vec3f,t:f32,pixel:f32)->vec4f{
  let crossWind=vec2f(-wind.y,wind.x);
  let flow=vec2f(dot(uv,wind.xy)-wind.z*t,dot(uv,crossWind));
  let gust=saltNoise(flow*vec2f(.13,.39)+.18*b.xy);
  let gain=mix(.62,1.48,mix(gust,.5,smoothstep(.4,2.,pixel)));
  let amplitude=.48;
  let gradient=a.xy+b.xy-local.yz+gain*(c.xy+amplitude*fine);
  let variance=loss.xy+(loss.zw+amplitude*amplitude*fineLoss)*gain*gain;
  // Match the central lobe, since GGX has much longer tails than the
  // Gaussian slope distribution of the spectrum.
  let alpha=sqrt(floorVariance+.58*variance);
  return vec4f(gradient,alpha);
}`,[lace])

const normalAt=wgslFn(`fn oceanNormal(p:vec3f,eye:vec3f,slope:vec2f)->vec3f{
  let view=normalize(eye-p);
  let normal=normalize(vec3f(slope.x,1.,slope.y));
  return normalize(normal+view*max(.0,.045-dot(view,normal)));
}`)

const light=wgslFn(`fn oceanLight(p:vec3f,uv:vec2f,alpha:vec2f,eye:vec3f,n:vec3f,a:vec4f,b:vec4f,c:vec4f,
    sky:vec3f,mirror:vec3f,weight:f32,shadow:f32,path:vec2f,haze:vec3f,sun:vec3f,key:vec3f,t:f32,amount:f32,local:vec4f,hs:f32,wind:vec3f,
    froth:texture_2d<f32>,smp:sampler,plumeTint:vec3f,
    deepColor:vec3f,scattering:vec3f,extinction:vec3f,hazeAmount:f32)->vec3f{
  let d=length(eye-p);
  let v=normalize(eye-p);
  let nl=saturate(dot(n,sun));
  let spec=waterSpecular(n,v,sun,wind.xy,alpha);
  let lit=path.x;
  let disk=lit*key*min(18.,.24*spec.y);
  let crest=smoothstep(-.16,.55,p.y/max(.05,hs));
  let compression=clamp(1.-a.z*b.z,0.,1.);
  let back=pow(max(0.,dot(-v,sun)),4.);
  let scatter=(.025+.75*back*(.18+.82*lit))*crest*crest*(.24+1.32*compression)*scattering*key;
  let deep=deepColor*(.36+.55*nl*(.3+.7*lit)+.52*crest)*(.5+.56*key);
  // Sea-green forward scatter is strongest through short sunward
  // paths. Distinguish a translucent crest from deep occluded troughs.
  let transmission=exp(-path.y*extinction);
  let broad=smoothstep(.4,.98,dot(-v,sun));
  let rim=(1.-lit)*broad*(.12+.88*crest)*(.45+.55*compression);
  let subsurface=(1.-transmission)*transmission*key*scattering*vec3f(1.,3.2,5.6)*rim;
  let reflected=mix(sky,mirror,weight);
  // Resolve the combined strain before applying a breakup threshold.
  // Preserve older foam even as an underlying crest starts expanding.
  let pressure=saturate(1.-a.z*b.z*mix(1.,c.z,.61));
  let history=max(a.w,b.w*.92)*(.77+.23*crest)+c.w*.14;
  let caps=whitecapCover(uv,wind,t,pressure,history,crest,amount,froth,smp,sun.xz);
  let dusk=1.-smoothstep(.07,.38,sun.y);
  let ambient=mix(vec3f(.31,.43,.55),vec3f(.32,.22,.21),dusk)*(.68+.38*key.r);
  let beam=key*(.14+.86*lit);
  let lather=foamLight(ambient,beam,plumeTint,caps.x,caps.y,.14+.88*nl+.72*caps.w,back)*(1.-shadow*.62);
  // Bubbles scatter through the openings beneath the specular surface.
  let plume=plumeTint*(.42+.69*key*nl*lit)*caps.z;
  let water=(mix(deep+scatter+subsurface+plume,reflected,spec.x)+disk*(1.-weight))*(1.-shadow*.69);
  // Hull wakes and touch disturbances retain their own bubble field.
  let mass=saturate(amount*local.w);
  let mist=hazeAmount*(1.-exp(-.0015*d)*(1.-smoothstep(260.,690.,d)));
  let dx=dpdx(uv);
  let dy=dpdy(uv);
  if(mass<=.001){return mix(mix(water,lather,caps.x),haze,mist);}
  let wake=wakeFroth(dx,dy,uv-wind.xy*t*.12,mass,smoothstep(.33,1.,local.w),sun.xz,froth,smp);
  let pigment=foamLight(vec3f(.41,.51,.56),beam,plumeTint,wake.x,wake.y,.14+.86*nl,back)*(1.-shadow*.35);
  // Submerged air shares the hull shadow with the water above it.
  let entrained=mix(water,plumeTint*(.56+.78*nl*key)*(1.-shadow*.69),wake.z*.63);
  let color=mix(mix(entrained,lather,caps.x),pigment,wake.x);
  return mix(color,haze,mist);
}`,[lace,wgsl(waterSpecular),wgsl(foamLightWGSL),wgsl(wakeFrothWGSL)])

export interface BluewaterOptions extends SeaState, OceanGridOptions {
  /** Vertex horizon trace against the two larger spectral patches. */
  waveShadows?:boolean
  /** False leaves the sky to the caller, with storm as the fallback atmosphere. */
  sky?:SkyStyle|false
  /** Live shared sun, environment and water properties. */
  lighting?:WaterLightingOptions
  interaction?:InteractionField
  reflections?:boolean
  /** Disable construction of spectral spray. */
  spray?:boolean
  /** Keep water fragments where this world-space predicate is true. */
  mask?:(position:Node<'vec3'>)=>Node<'bool'>
  /** Optional occlusion at the displaced surface, zero lit to one shadowed. */
  shadow?:(position:Node<'vec3'>)=>Node<'float'>
}

/** Owns the frequency bands, sky and spray. The optional interaction
 * field is borrowed. Step that field before calling update. */
export function createBluewater(scene:Scene,options:BluewaterOptions={}){
  assertWaterScene(scene)
  const {meshDensity=8,reflectionScale=.5}=options
  checkOceanGrid(meshDensity,reflectionScale)
  const waves=createWaveBands(options)
  const live=bindLighting(options.lighting)
  const sample=environment(options.lighting,options.sky===false?scene:undefined)
  const time=uniform(0),foam=uniform(1)
  const direction=options.direction??.7,speed=options.windSpeed??10
  const map=frothTexture(),froth=texture(map)
  const wind=uniform(whitecapWind(direction,speed))
  const patch=positionGeometry.xz.add(cameraPosition.xz.mul(meshDensity).floor().div(meshDensity))
  const coords=varying(patch)
  const distance=patch.sub(cameraPosition.xz).length()
  const short=waves.bands[2]
  const moments=glintMoments(waves.bands)
  const filter=glintFilter({uv:coords,p:positionWorld,eye:cameraPosition,
    params:uniform(moments),density:float(short.size/short.length)}) as Node<'vec2'>
  const terms=waves.bands.map(({shape,slope,size,length})=>{
    const uv=patch.div(length).add(.5/size)
    // Geometry resolves wavelengths down to the lattice spacing. The
    // normal below represents the full filtered derivative, not an extra
    // bump on top of the displaced triangle's geometric normal.
    const lod=distance.div(length*.35).max(Math.max(1,size/(length*meshDensity))).log2()
    const displacement=texture(shape,uv).level(lod)
    const level=filter.x.sub(Math.log2(length/short.length)).max(0)
    const normal=texture(slope,coords.div(length).add(.5/size)).level(level)
    return {displacement,normal}
  })
  const [a,b,c]=terms.map(term=>term.normal)
  const offset=terms[0].displacement.xyz.add(terms[1].displacement.xyz).add(terms[2].displacement.xyz)
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const base=vec3(patch.x,float(0),patch.y).add(offset)
  const disturbance=options.interaction?localDisturbance(options.interaction,base.xz):vec4(0)
  material.positionNode=base.add(vec3(0,disturbance.x,0))
  const args={p:positionWorld,eye:cameraPosition,a,b,c,local:varying(disturbance)}
  const table=slopeLoss(waves.bands,direction)
  const lossAt=(level:Node<'float'>)=>texture(table,vec2(level.add(.5).div(16),.5)).level(float(0))
  // Extend the short band into the capillary range. A smaller copy of
  // the same dispersive field travels more slowly, with downwind slip
  // and phase distortion from chop. Filter at its own texel density.
  const scale=3.27
  const uv=coords.sub(wind.xy.mul(time).mul(.42)).add(b.xy.mul(.13))
  const lod=filter.y.mul(scale*short.size/short.length).max(1).log2()
  const fine=texture(short.slope,uv.mul(scale/short.length).add(.5/short.size)).level(lod)
  const extra=live?.roughness??float(0)
  const floorVariance=extra.mul(extra).add(.0002+.39*moments.z)
  const slope=gloss({uv:coords,a,b,c,local:args.local,loss:lossAt(filter.x),fine:fine.xy,fineLoss:lossAt(lod).zw,
    wind,t:time,pixel:filter.y,floorVariance}) as Node<'vec4'>
  const normal=normalAt({p:positionWorld,eye:cameraPosition,slope:slope.xy}) as Node<'vec3'>
  const along=normal.cross(vec3(wind.x,0,wind.y)).normalize().cross(normal)
  const across=normal.cross(along)
  const view=cameraPosition.sub(positionWorld).normalize()
  const projected=vec2(view.dot(along),view.dot(across)).mul(slope.zw)
  const spread=projected.length().add(view.dot(normal).mul(slope.zw.length().mul(.5)))
  const {sky,sample:clouds}=filteredOceanSky({style:options.sky===false?'storm':options.sky,lighting:options.lighting})
  if(options.sky!==false)scene.add(sky.mesh)
  const drift=options.spray===false?undefined:createSpindrift(scene,waves,direction,speed,sky)
  // The planar hull depth mask is often half resolution.
  // Project with a broader slope footprint so a capillary cannot switch
  // the entire reflection on and off as it crosses a depth edge.
  const hullSlope=a.xy.add(b.xy).sub(args.local.yz).add(c.xy.mul(.53))
  const hullNormal=normalAt({p:positionWorld,eye:cameraPosition,slope:hullSlope}) as Node<'vec3'>
  const vessel=createVesselReflection(hullNormal,options.reflections??false,reflectionScale,spread)
  function reflection(){
    if(!sample)return clouds(reflect(view.negate(),normal),spread)
    // Four symmetric facets for borrowed environments. PMREM already
    // applies the caller's roughness, so only add the spectral width.
    const source=options.lighting?.environment??scene.environment??scene.background
    const pmrem=source&&'isPMREMTexture' in source&&source.isPMREMTexture
    const width=pmrem?slope.zw.mul(slope.zw).sub(extra.mul(extra)).max(0).sqrt():slope.zw
    const pair=(delta:Node<'vec3'>)=>sample(reflect(view.negate(),normal.add(delta).normalize()))
      .add(sample(reflect(view.negate(),normal.sub(delta).normalize())))
    return pair(along.mul(width.x)).add(pair(across.mul(width.y))).mul(.25)
  }
  const swell=texture(waves.bands[0].shape)
  const path=options.waveShadows?varying(waveVisibility({
    uv:patch,here:terms[0].displacement.xyz.add(terms[1].displacement.xyz),
    sun:sky.sun,range:distance,swell,chop:texture(waves.bands[1].shape),smp:swell,
  }) as Node<'vec2'>):vec2(1,0)
  material.colorNode=light({...args,path,uv:coords,alpha:slope.zw,n:normal,sky:reflection(),
    froth,smp:froth,plumeTint:live?.scatter??vec3(.03,.21,.2),
    deepColor:live?.deep??vec3(.003,.049,.061),...crestMedium(options.lighting),
    hazeAmount:presetHaze(),
    shadow:options.shadow?vessel.shadow.max(options.shadow(positionWorld).clamp(0,1)):vessel.shadow,
    weight:vessel.weight,mirror:vessel.rgb,sun:sky.sun,
    haze:sample?sample(positionWorld.sub(cameraPosition).normalize()):sky.haze(positionWorld.sub(cameraPosition)),
    key:sky.sunColor,t:time,amount:live?foam.mul(live.foam):foam,wind,hs:uniform(waves.significantHeight)}) as Node<'vec3'>
  if(options.mask)material.maskNode=options.mask(positionWorld)
  const mesh=new Mesh(offshoreGrid(meshDensity),material)
  mesh.frustumCulled=false
  mesh.name='Spectral ocean'
  if(vessel.mirror)mesh.add(vessel.mirror.target)
  scene.add(mesh)
  let disposed=false
  const eye=new Vector3()
  return {
    mesh,waves,sky,foam,setVessel:vessel.set,
    get time(){return time.value},
    /** Optional GPU culling. Once used, call after update and camera placement,
     * before drawing each new time or eye XZ. A horizontal mirror can reuse it. */
    prepare(renderer:WebGPURenderer,camera:Camera){
      if(disposed)throw Error('Bluewater disposed')
      assertWaterRenderer(renderer)
      drift?.prepare(renderer,camera.getWorldPosition(eye))
    },
    update(renderer:WebGPURenderer,t:number,{spray=true,foam:amount}:{spray?:boolean;foam?:number}={}){
      if(disposed)throw Error('Bluewater disposed')
      assertWaterRenderer(renderer)
      if(amount!==undefined&&(!Number.isFinite(amount)||amount<0))throw RangeError('Invalid foam amount')
      waves.update(renderer,t)
      time.value=t
      sky.update(renderer,t)
      drift?.update(t,spray)
      if(amount!==undefined)foam.value=amount
    },
    dispose(){
      if(disposed)return
      disposed=true
      mesh.removeFromParent()
      mesh.geometry.dispose()
      material.dispose()
      map.dispose()
      table.dispose()
      vessel.dispose()
      drift?.dispose()
      sky.dispose()
      waves.dispose()
    },
  }
}
