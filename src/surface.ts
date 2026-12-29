import {createRipplePair} from './detail/ripple-pair.js'
import { frothTexture } from './spectral/froth.js'
import { planarFilter } from './planar-filter.js'
import type {Shoaling} from './shoaling.js'
import {shoalNode} from './shoal-node.js'
import { checkOceanGrid, type OceanGridOptions } from './ocean-grid.js'
import {coloniesWGSL,planktonLightWGSL} from './plankton-light.js'
import {windRipples as makeWindRipples} from './wind-ripples.js'
import {checkCapacity} from './fleet.js'
import {lampReflections,type WaterLamp} from './lamps.js'
import type { Rain } from './rain.js'
import { makeOceanSky } from './spectral/sky.js'
import { underside } from './submerged.js'
import { patchFadeWGSL, shoreWGSL, type Shoreline } from './shoreline.js'
import {
  DoubleSide, BackSide, Mesh, NoBlending, Vector3, Vector4, MeshBasicNodeMaterial, PlaneGeometry, SphereGeometry,
  type Vector2, type Node, type Scene, type StorageBufferAttribute, type UniformNode,
} from 'three/webgpu'
import {
  cameraPosition, cameraViewMatrix, float, frontFacing, normalize, reflect, reflector, screenSize, screenUV, texture, floor, fract, mix, positionGeometry, positionWorld, storage,
  uint, uniform, varying, vec2, vec3, vec4, wgsl, wgslFn,
} from 'three/tsl'
import { createTransmission } from './transmission.js'
import {rippleLights,bindLighting,environment,presetHaze,type WaterLightingOptions} from './lighting.js'
import { grades, presetSun, opticsWGSL, type WaterLighting } from './optics.js'
import { SUN, swellWGSL, type WaterStyle } from './waves.js'

/** Central 64m stays dense. Extend the same continuous lattice to the horizon. */
function oceanGrid(density:number,moving:boolean) {
  const geometry = new PlaneGeometry(96,96,96*density,96*density).rotateX(-Math.PI/2)
  if(moving)return geometry
  const p = geometry.attributes.position
  const extend = (s: number) => s + Math.sign(s)*512*Math.pow(Math.max(Math.abs(s)-32,0)/16,4)
  for (let i=0; i<p.count; ++i) p.setXYZ(i,extend(p.getX(i)),0,extend(p.getZ(i)))
  return geometry
}

/**
 * Untransformed world-space ocean with a centered 64m interaction patch.
 * Caller owns the time uniform and simulation field. Add water to the scene.
 * Add the sky only when needed. Supply environmentScene to use the scene's
 * environment or background as a fallback for lighting.environment.
 */
export function createSurface(
  field: StorageBufferAttribute, time: UniformNode<'float',number>,
  {style='reef',size=Math.sqrt(field.count),shoreDistance,reflections=false,transmission=false,shoreline:shoreProfile,swellScale=1,underwater=false,
    window,shoaling,meshDensity=4,reflectionScale=.5,internalReflections=false,volumetricSky=false,windRipples,ripples:useRipples=(windRipples??swellScale>0)&&meshDensity>=3&&size>=193,rain,lighting:input=style,environmentScene,lamps=[],hullCapacity=1,foamHistory,plankton,mask}:OceanGridOptions & {
    window?:{origin:UniformNode<'vec2',Vector2>;focus:UniformNode<'vec2',Vector2>}
    style?:WaterStyle; size?:number; shoreDistance?:StorageBufferAttribute; reflections?:boolean; transmission?:boolean;
    shoreline?:Shoreline; swellScale?:number; underwater?:boolean;
    shoaling?:Shoaling; plankton?:StorageBufferAttribute; internalReflections?:boolean; hullCapacity?:number; foamHistory?:StorageBufferAttribute; volumetricSky?:boolean; windRipples?:boolean; ripples?:boolean; rain?:Rain; lighting?:WaterLighting|WaterLightingOptions; environmentScene?:Scene; lamps?:readonly WaterLamp[]
    mask?:(position:Node<'vec3'>)=>Node<'bool'>
  }={},
) {
  checkOceanGrid(meshDensity,reflectionScale)
  if (!Number.isInteger(size) || size < 2 || field.itemSize !== 4 || field.count !== size*size) {
    throw new RangeError('Expected one vec4 per cell of a square field with side >= 2')
  }
  if (shoreDistance && (shoreDistance.itemSize !== 1 || shoreDistance.count !== size*size)) {
    throw new RangeError('Expected one signed distance per interaction cell')
  }
  if(!Number.isFinite(swellScale)||swellScale<0||swellScale>2)throw new RangeError("Invalid swell scale")
  if(foamHistory && (foamHistory.count!==size*size || foamHistory.itemSize!==4)){
    throw new RangeError('Expected a vec4 of foam history per cell')
  }
  if(plankton && (plankton.count!==size*size || plankton.itemSize!==4)){
    throw new RangeError('Expected a vec4 of plankton light per cell')
  }
  const shoreline = shoreWGSL(shoreProfile)
  const lighting=typeof input==='string'?input:style
  const options=typeof input==='object'?input:undefined
  const live=bindLighting(options)
  const sample=environment(options,environmentScene)
  const grade=grades[lighting]
  const sunDir=live?.sun??vec3(...presetSun(lighting)).normalize()
  const sunTint=live?.key??vec3(...grade.sun).mul(grade.sunPower)
  const foam = uniform(1)
  const amount=live?foam.mul(live.foam):foam
  const hulls=Array.from({length:checkCapacity(hullCapacity)},()=>uniform(new Vector4(0,0,0,0)))
  const hull=hulls[0]
  if(volumetricSky&&(lighting==='twilight'||lighting==='polar'||lighting==='moonlight'))throw RangeError(`lighting=${lighting} requires the analytic sky. Set volumetricSky=false instead of true`)
  if(lamps.length>8)throw RangeError(`lamps.length=${lamps.length}. Expected at most eight water lamps`)
  const ripples=useRipples?createRipplePair({reef:6,storm:15,sunset:8}[style],.95,size>=385?512:256):null
  const optics = wgsl(opticsWGSL(style,lighting,!!foamHistory,windRipples||useRipples,!!window,useRipples))
  const skyStyle=lighting==='twilight'||lighting==='polar'||lighting==='moonlight'?style:lighting
  const clouds=volumetricSky?makeOceanSky({style:skyStyle==='reef'?'day':skyStyle,lighting:options,direction:new Vector3(...SUN[skyStyle])}):null
  function simpleSky(){
    const shadeSky = wgslFn(`fn shadeSky(p: vec3f, eye: vec3f, t: f32,sunDir:vec3f,sunTint:vec3f) -> vec3f {
      return skyColorAt(normalize(p-eye),t,sunDir,sunTint);
    }`, [optics])
    const skyMaterial = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false })
    skyMaterial.positionNode = positionGeometry.add(cameraPosition)
    skyMaterial.colorNode = shadeSky({p: positionWorld, eye: cameraPosition, t: time,sunDir,sunTint}) as Node<'vec3'>
    const sky = new Mesh(new SphereGeometry(60,32,16), skyMaterial)
    sky.frustumCulled = false
    sky.renderOrder = -1000
    return sky
  }
  const sky=clouds?.mesh??simpleSky()

  if(!swellScale)shoaling=undefined
  const displacement = wgslFn(`fn oceanState(
      p: vec2f, ${window?"relative:vec2f, ":""}t: f32, uv: vec2f, a: vec4f, b: vec4f, c: vec4f, d: vec4f${shoaling?", incident:vec3f":""}
    ) -> vec4f {
      var swell = vec3f(0.0);
      ${!swellScale?"":shoaling?"swell=incident;":swellWGSL(style)}
      let cell = mix(mix(a,b,uv.x), mix(c,d,uv.x), uv.y);
      let grad = vec2f(mix(b.x-a.x,d.x-c.x,uv.y),mix(c.x-a.x,d.x-b.x,uv.x));
      let fade = patchFade(${window?"relative,23.,28.":"p,28.,32."});
      let local = vec3f(cell.x,grad*${(size-1)/64});
      // Decrease displacement where the grid spacing exceeds the shortest bands.
      let resolve = patchFade(${window?"relative":"p"},36.,88.);
      let wave = (swell*resolve.x + vec3f(0.,swell.x*resolve.yz))*${swellScale}
        + local*fade.x + vec3f(0.,local.x*fade.yz);
      let foam = cell.w*fade.x;
      ${shoreline}
    }`,[wgsl(patchFadeWGSL)])
  // Four aligned read-only loads per vertex, independent of screen resolution.
  const cells = storage(field,'vec4').toReadOnly()
  // Keep the dense vertices on a world lattice, independent of solver
  // shifts. Stretch only the apron, continuously about the unsnapped focus.
  function trackingGrid(focus:Node<'vec2'>){
    const lattice=positionGeometry.xz.mul(meshDensity).round().add(focus.mul(meshDensity).round())
    const world=lattice.div(meshDensity)
    const delta=world.sub(focus)
    const stretch=delta.abs().sub(32).max(0).div(16).pow(4).mul(512)
    return world.add(delta.sign().mul(stretch))
  }
  const planar=window?trackingGrid(window.focus):positionGeometry.xz
  const relative=window?planar.sub(window.focus):planar
  // Subtract integer cells after scaling. A fractional cell width must
  // never flip the side of a normal's finite difference during a shift.
  const scale=(size-1)/64
  const coordinates=window?planar.mul(scale).add((size-1)/2).sub(window.origin.mul(scale).round())
    :planar.add(32).mul(scale)
  const grid = coordinates.clamp(0,size-1.0001)
  const ij = floor(grid)
  const index = uint(ij.y.mul(size).add(ij.x))
  const a = cells.element(index)
  const distance=shoreDistance&&storage(shoreDistance,'float').toReadOnly()
  const f=fract(grid)
  const shore=distance?mix(
    mix(distance.element(index),distance.element(index.add(uint(1))),f.x),
    mix(distance.element(index.add(uint(size))),distance.element(index.add(uint(size+1))),f.x),
    f.y,
  ):float(2.5)
  const labels=foamHistory && storage(foamHistory,'vec4').toReadOnly()
  // Fade every history channel before the edge can enter the visible
  // region. The non-history path also reads a local velocity for froth.
  const weight=relative.abs().x.max(relative.abs().y).smoothstep(23,28).oneMinus()
  const history=labels&&mix(
    mix(labels.element(index),labels.element(index.add(uint(1))),f.x),
    mix(labels.element(index.add(uint(size))),labels.element(index.add(uint(size+1))),f.x),
    f.y,
  )
  const flow=history?varying(window?history.mul(weight):history)
    :varying(window?a.yz.mul(weight):vec2(a.yz))
  const shelf = displacement({
    ...(shoaling?{incident:shoalNode(shoaling,style)(planar,time)}:{}),
    ...(window?{relative}:{}),
    p: planar,t: time,uv: fract(grid),a,b: cells.element(index.add(uint(1))),
    c: cells.element(index.add(uint(size))),d: cells.element(index.add(uint(size+1))),
  }) as Node<'vec4'>
  const state=shoreProfile?.deform?.(planar,shelf)??shelf
  // Three renders the scene with an oblique near plane at sea level. Displace
  // screen UVs along the view-space surface slope and fade off-screen samples
  // back to analytic sky rather than stretching the edge pixels.
  const mirror = reflections ? reflector({ resolutionScale: reflectionScale, generateMipmaps: true, bounces: false }) : null
  const swellState = varying(state)
  const resolved = rain?.surface(swellState)??swellState
  const shelter=wgslFn(`fn coastalRipples(p:vec2f,t:f32,state:vec4f,detail:vec3f)->vec3f{
    let wind=vec2f(.58,.81);
    let gust=waterNoiseGrad(p*.31-wind*t*.42).x;
    let lee=smoothstep(-.15,.22,-dot(wind,state.yz));
    let gain=(.97+.38*gust)*(1.-.18*lee)*(1.-.67*saturate(state.w));
    // Coastal state stores height derivatives, opposite to normal slopes.
    return vec3f(-gain*detail.xy,detail.z*gain*gain);
  }`,[optics])
  const detail=ripples?shelter(positionWorld.xz,time,resolved,ripples.sample(positionWorld.xz)) as Node<'vec3'>
    :windRipples?makeWindRipples(style,optics)(positionWorld.xz,time,resolved) as Node<'vec3'>:null
  const surfaceState=detail?vec4(resolved.x,resolved.yz.add(detail.xy),resolved.w):resolved
  // Even without the wind spectrum, let short waves bend the bed lookup.
  // Otherwise a damped shoreline reflects ripples over perfectly still sand.
  const ripple=wgslFn(`fn sceneRipple(p:vec2f,t:f32)->vec2f{
    let pixel=max(length(dpdx(p)),length(dpdy(p)));
    return waterNoiseGrad(p*3.6-vec2f(2.1,2.8)*t).yz*.063*(1.-smoothstep(.04,.18,pixel));
  }`,[optics])
  const bent=detail?surfaceState:vec4(resolved.x,resolved.yz.add(ripple(positionWorld.xz,time) as Node<'vec2'>),resolved.w)
  const coords = wgslFn(`fn mirrorCoords(
    st: vec2f, v: mat4x4f, s: vec4f, p: vec3f, eye: vec3f, size:vec2f, width:f32
  ) -> vec4f {
    let view = normalize(eye-p);
    let right = vec2f(v[0].x, v[2].x);
    let slopes = s.yz;
    let offset = vec2f(dot(slopes,right)*0.052, dot(slopes,view.xz)*0.10);
    return planarTap(st,offset,size,width,1.-smoothstep(.48,.93,length(slopes)));
  }`,[planarFilter])
  const projected = coords({
    st: screenUV.flipX(), v: cameraViewMatrix, s: bent,
    p: positionWorld, eye: cameraPosition, size:screenSize.mul(reflectionScale),
    width:(live?.roughness??float(0)).add(detail?detail.z.sqrt():.024),
  }) as Node<'vec4'>
  if (mirror) {
    mirror.target.rotation.x = -Math.PI/2
    mirror.uvNode = projected.xy
    mirror.levelNode = projected.w
  }
  const through=ripples&&transmission
    ?vec4(resolved.x,resolved.yz.sub(ripples.transmitted(positionWorld.xz).mul(resolved.w.clamp(0,1).mul(-.67).add(1))),resolved.w)
    :bent
  const refraction = transmission ? createTransmission(through) : null
  const map=frothTexture(),froth=texture(map)
  const shadeWater = wgslFn(`fn shadeWater(p: vec3f, eye: vec3f, t: f32, s: vec4f, flow: ${foamHistory?'vec4f':'vec2f'}, boat: vec4f, amount: f32, sdf: f32, reflectedScene: vec3f, blend: f32, bed: vec4f, bedSlope:vec2f, skyLight: vec3f, horizon: vec3f,
    sunDir:vec3f,sunTint:vec3f,direct:vec3f,deep:vec3f,shallow:vec3f,scatter:vec3f,extinction:vec3f,widthExtra:f32,hazeAmount:f32,froth:texture_2d<f32>,smp:sampler${detail?", variance:f32":""}) -> vec3f {
    return oceanColor(p,eye,t,s,flow,boat,amount,sdf,reflectedScene,blend,bed,bedSlope,skyLight,horizon,sunDir,sunTint,direct,deep,shallow,scatter,extinction,widthExtra,hazeAmount,froth,smp${detail?",variance":""});
  }`, [optics])
  const material = new MeshBasicNodeMaterial({ transparent: transmission, blending: NoBlending })
  material.positionNode = vec3(planar.x,state.x,planar.y)
  // The planar pass already sees the clouds. Use a cheaper air model as
  // its fallback, reserving the seven-step reflection for mirror-free water.
  const ray=positionWorld.sub(cameraPosition)
  const waveNormal=normalize(vec3(surfaceState.y.negate(),1,surfaceState.z.negate()))
  const opticalNormal=detail?waveNormal:wgslFn(`fn reflectedNormal(p:vec2f,s:vec4f,t:f32)->vec3f{
      return coastalNormal(p,s,t);
    }`,[optics])(positionWorld.xz,surfaceState,time) as Node<'vec3'>
  const normal=sample?opticalNormal:waveNormal
  const reflected=reflect(normalize(ray),normal)
  const air=vec3(reflected.x,reflected.y.abs(),reflected.z)
  material.colorNode = shadeWater({
    froth,smp:froth,
    ...(detail?{variance:detail.z}:{}),
    sunDir,sunTint,direct:live?.key??vec3(1),deep:live?.deep??vec3(...grade.deep),
    shallow:live?.shallow??live?.deep??vec3(...grade.shallow),scatter:live?.scatter??vec3(...grade.scatter),
    extinction:live?.absorption??vec3(.43,.165,.115),widthExtra:live?.roughness??float(0),hazeAmount:presetHaze(),
    skyLight:sample?sample(reflected):clouds?(mirror?clouds.haze(air):clouds.reflection(air)):vec3(-1),
    horizon:sample?sample(ray.normalize()):clouds?clouds.haze(ray):vec3(-1),
    p: positionWorld, eye: cameraPosition, t: time, s: surfaceState, flow, bedSlope:through.yz,
    boat: hull, amount, sdf: varying(shore),
    bed: refraction?.sample ?? vec4(0,0,0,-1),
    reflectedScene: mirror ? mirror.rgb : vec3(0), blend: mirror ? projected.z : float(0),
  }) as Node<'vec3'>
  if(shoreProfile&&refraction){
    // At the beach the water mesh ends against dry sand. Lose the
    // reflection and tint as the film thickness tends to zero.
    const bed=refraction.sample
    material.colorNode=mix(bed.rgb,material.colorNode as Node<'vec3'>,bed.w.smoothstep(0,.12))
  }
  if(hullCapacity>1){
    // Slot zero includes the primary launch's reflection mask and bed
    // shadow. Additional hulls darken their own projected water contacts.
    const contact=wgslFn(`fn fleetShadow(p:vec3f,boat:vec4f)->f32{
      let delta=p.xz-boat.xy;
      let speed=length(boat.zw);
      let axis=boat.zw/max(.001,speed);
      let along=dot(delta,axis);
      let beam=dot(delta,vec2f(-axis.y,axis.x));
      let edge=length(vec2f(along-clamp(along,-1.56,1.22),beam));
      let width=.74-.25*smoothstep(.52,1.9,along);
      return 1.-.69*smoothstep(.0,.2,speed)*(1.-smoothstep(width-.13,width+.57,edge));
    }`)
    for(const other of hulls.slice(1)){
      material.colorNode=(material.colorNode as Node<'vec3'>).mul(contact(positionWorld,other) as Node<'float'>)
    }
  }
  const glow=uniform(1)
  if(plankton){
    const buffer=storage(plankton,'vec4').toReadOnly()
    const light=varying(mix(
      mix(buffer.element(index),buffer.element(index.add(uint(1))),f.x),
      mix(buffer.element(index.add(uint(size))),buffer.element(index.add(uint(size+1))),f.x),
      f.y,
    ))
    const emission=wgslFn(planktonLightWGSL,[optics,wgsl(coloniesWGSL)])
    const flash=emission(positionWorld,cameraPosition,time,surfaceState,light) as Node<'vec3'>
    material.colorNode=(material.colorNode as Node<'vec3'>).add(flash.mul(glow))
  }
  if(lamps.length){
    const local=rippleLights(lamps,resolved,lighting==='moonlight'?sunDir:undefined)??lampReflections(lamps,surfaceState,time)
    material.colorNode=(material.colorNode as Node<'vec3'>).add(local)
  }
  if(rain){
    const sheet=vec3(.46,.58,.88).mul(rain.flash)
    material.colorNode=rain.haze((material.colorNode as Node<'vec3'>).add(sheet.mul(.26)))
    sky.material.colorNode=rain.haze((sky.material.colorNode as Node<'vec3'>).add(sheet),true)
  }
  const inside=underwater?underside(optics,surfaceState,time,amount,internalReflections,reflectionScale,{sunDir,sunTint},sample,options):null
  if(inside){
    material.side=DoubleSide
    material.forceSinglePass=true
    material.colorNode=frontFacing.select(material.colorNode as Node<'vec3'>,inside.color)
  }
  if(mask)material.maskNode=mask(positionWorld)
  const water = new Mesh(oceanGrid(meshDensity,!!window),material)
  if (transmission) water.renderOrder = -1000
  if (mirror) water.add(mirror.target)
  if (inside?.mirror) water.add(inside.mirror.target)
  water.frustumCulled = false
  let disposed=false
  return {
    water, sky, foam, glow, hull, hulls, clouds, ripples, opticalNormal,
    dispose() {
      if(disposed)return
      disposed=true
      map.dispose()
      mirror?.dispose()
      inside?.mirror?.dispose()
      refraction?.dispose()
      clouds?.dispose()
      ripples?.dispose()
      for (const obj of clouds?[water]:[water,sky]) {
        obj.removeFromParent()
        obj.geometry.dispose()
        obj.material.dispose()
      }
    },
  }
}
