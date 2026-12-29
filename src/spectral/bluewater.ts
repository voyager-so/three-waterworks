import { foamStructure } from '../detail/foam-structure.js'
import { createRipplePair } from '../detail/ripple-pair.js'
import { waveVisibility } from './horizon.js'
import { checkOceanGrid, type OceanGridOptions } from '../ocean-grid.js'
import {
  DoubleSide, Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3, type Camera, type Node, type Scene, type WebGPURenderer,
} from 'three/webgpu'
import {
  cameraPosition, float, mix, positionGeometry, positionWorld, reflect, texture,
  uniform, varying, vec2, vec3, vec4, wgsl, wgslFn,
} from 'three/tsl'
import { foamLightWGSL, frothTexture, wakeFrothWGSL } from './froth.js'
import { createLip, createWetLens } from './lip.js'
import { createRollers } from './rollers.js'
import { lace, spilling, whitecapWind } from './whitecaps.js'
import { closeRipples, glintFilter, glintMoments, slopeBudget, slopeLoss, waterSpecular } from './glints.js'
import { createVesselReflection } from './reflection.js'
import type { InteractionField } from '../interaction.js'
import { createLocalSampler } from './local.js'
import { createSpindrift } from './drift.js'
import {bindLighting,environment,presetHaze,type WaterLightingOptions} from '../lighting.js'
import { filteredOceanSky, type SkyStyle } from './sky.js'
import { waveBands, type SeaState } from './bands.js'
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

// Work in material space so short waves and gusts ride the swell.
// Return slope and the two GGX widths together for all lighting paths.
const gloss=wgslFn(`fn oceanSlope(uv:vec2f,a:vec4f,b:vec4f,c:vec4f,local:vec4f,loss:vec4f,fine:vec2f,fineLoss:vec2f,
    floorVariance:f32,chop:f32,fft:f32,wind:vec3f,t:f32,pixel:f32)->vec4f{
  let crossWind=vec2f(-wind.y,wind.x);
  // A gust crosses several crests while the froth slips more slowly.
  // Carry its energy into the filtered lobe as well as the normal.
  let flow=vec2f(dot(uv,wind.xy)-wind.z*t*4.,dot(uv,crossWind));
  let gust=saltNoise(flow*vec2f(.055,.18)+.21*b.xy);
  let gale=smoothstep(.15,.51,wind.z);
  let gain=1.+mix(.19,.28,gale)*(gust-.5)*(1.-smoothstep(.6,3.,pixel));
  // Positive normal slope faces downwind. Shelter capillaries on
  // this face, in aerated water, and along the disturbed wake.
  let lee=smoothstep(-.16,.26,dot(a.xy+b.xy,wind.xy));
  let foam=saturate(local.w+max(a.w,b.w*.7)*smoothstep(.11,.37,wind.z));
  let shelter=(1.-.15*lee)*(1.-.52*foam)*(1.-.3*saturate(length(local.yz)*3.));
  let amplitude=mix(.48,1.055*shelter,fft);
  // A grazing ray sweeps across many capillaries as a crest rises.
  // Transfer the exposed slope into its second moment, especially
  // in a gale where the orbital velocity is high.
  let dx=dpdx(uv);
  let dy=dpdy(uv);
  let aspect=2.*abs(dx.x*dy.y-dx.y*dy.x)/max(.00000001,dot(dx,dx)+dot(dy,dy));
  let shutter=1.-(.22+.47*gale)*(1.-smoothstep(.42,.96,aspect));
  let gradient=a.xy+b.xy-local.yz+gain*(chop*c.xy+amplitude*shutter*fine);
  let exposed=fineLoss+(1.-shutter*shutter)*dot(fine,fine)*vec2f(.59,.41);
  let variance=loss.xy+(chop*chop*loss.zw+amplitude*amplitude*exposed)*gain*gain;
  // Match the central lobe, since GGX has much longer tails than the
  // Gaussian slope distribution of the spectrum.
  let alpha=sqrt(floorVariance+(.58+.24*gale)*variance);
  return vec4f(gradient,alpha);
}`,[lace])

const normalAt=wgslFn(`fn oceanNormal(p:vec3f,eye:vec3f,slope:vec2f)->vec3f{
  let view=normalize(eye-p);
  let normal=normalize(vec3f(slope.x,1.,slope.y));
  // Redirect back-facing facets gradually instead of clamping a
  // complete lee face to one grazing reflection angle.
  let nv=dot(view,normal);
  return normalize(normal+view*(sqrt(nv*nv+.0064)-nv));
}`)

const light=wgslFn(`fn oceanLight(p:vec3f,uv:vec2f,alpha:vec2f,eye:vec3f,n:vec3f,a:vec4f,b:vec4f,c:vec4f,
    sky:vec3f,mirror:vec3f,weight:f32,shadow:f32,path:vec2f,haze:vec3f,sun:vec3f,key:vec3f,t:f32,amount:f32,local:vec4f,hs:f32,wind:vec3f,storm:f32,young:f32,
    froth:texture_2d<f32>,smp:sampler,cells:texture_2d<f32>,plumeTint:vec3f,
    roller:vec4f,drained:vec2f,spillShadow:f32,spill:f32,deepColor:vec3f,scattering:vec3f,extinction:vec3f,hazeAmount:f32)->vec3f{
  let d=length(eye-p);
  let v=normalize(eye-p);
  let nl=saturate(dot(n,sun));
  let spec=waterSpecular(n,v,sun,wind.xy,alpha);
  let lit=path.x;
  // Concentrate the resolved sun in separate capillary glints.
  let sharpness=smoothstep(.1,.45,key.r)*(1.-smoothstep(.085,.22,sun.y));
  let sparkle=waterSpecular(n,v,sun,wind.xy,max(vec2f(.028),alpha*.57));
  // Daylight combines the broad reflection with compact glints.
  // Only the broad lobe catches the diffuse light under cloud.
  let noon=smoothstep(.11,.46,sun.y);
  let direct=mix(.16*spec.y,.31*spec.y+.235*sparkle.y,noon);
  let disk=storm*lit*key*.048*min(23.,spec.y)+lit*key*(1.-storm)*min(18.,mix(direct,.037*spec.y+.37*sparkle.y,sharpness));
  let crest=smoothstep(-.16,.55,p.y/max(.05,hs));
  let compression=saturate(2.-a.z-b.z);
  let back=pow(max(0.,dot(-v,sun)),4.);
  let scatter=mix(1.,smoothstep(.5,.95,crest)*1.5,storm)*(.79+.42*nl)*(.036+.86*back*(.18+.82*lit))*crest*crest*(.24+1.32*compression)*scattering*key;
  let body=mix(mix(vec3f(.017,.039,.054),vec3f(.035,.038,.039),young),vec3f(.024,.069,.074),spill);
  let deep=mix(deepColor,body,storm)*(.36+.55*nl*(.3+.7*lit)+.52*crest)*(.5+.56*key+.19*storm);
  // Sea-green forward scatter is strongest through short sunward
  // paths. Distinguish a translucent crest from deep occluded troughs.
  let transmission=exp(-path.y*extinction);
  let broad=smoothstep(.4,.98,dot(-v,sun));
  let rim=(1.-lit)*broad*(.12+.88*crest)*(.45+.55*compression);
  let subsurface=(1.-transmission)*transmission*key*scattering*vec3f(1.,4.1,7.2)*rim;
  let reflected=mix(sky,mirror,weight);
  // Approximate combined area loss to first order.
  // A breaker starts when convergence exceeds the onset threshold.
  // Modulate the lip by the shortest resolved gravity waves.
  let gale=smoothstep(.35,.52,wind.z);
  let pressure=saturate(2.-a.z-b.z+(.12+mix(.38,.12,young)*gale)*(1.-c.z));
  let history=(max(a.w,b.w*.77)+.2*min(a.w,b.w))*(1.-.28*smoothstep(15.,65.,d));
  let coverage=whitecapCover(uv,wind,pressure,history,crest,amount,froth,cells,smp,sun.xz,young);
  // A thin film catches little light. Concentrate the brilliant
  // bubbles on the tips, leaving a darker trail on the wave face.
  // Mip averaging erases the shortest compression peaks first.
  // Retain a contribution from their parcel history on distant lips.
  let breaking=young*gale;
  let unresolved=breaking*smoothstep(.12,1.,fwidth(uv.x)+fwidth(uv.y));
  let depth=smoothstep(.16-.07*breaking,.5-.18*breaking,pressure+.12*unresolved*history);
  let film=mix(1.,.09+.83*mix(depth*depth,depth,breaking),smoothstep(.235,.42,wind.z));
  let tips=smoothstep(.12,.33,1.-c.z)*smoothstep(.12,.3,pressure);
  let opacity=saturate(coverage.x*(film+mix(.6,.43,young)*gale*tips+.24*breaking*history*(1.-depth)));
  var caps=vec4f(opacity,coverage.y,coverage.z*sqrt(film)*(1.-mix(.55,.9,young)*gale),coverage.w);
  if(spill>.5){
    caps=spillingCap(uv,wind,amount,pressure,caps,roller,drained,spillShadow,sun.xz,froth,smp,cells);
  }
  let dusk=(1.-young*storm)*(1.-smoothstep(.07,.38,sun.y));
  let overcast=mix(vec3f(.31,.43,.55),mix(vec3f(.63,.7,.78),vec3f(.62,.535,.45),young*(1.-spill)),gale);
  let ambient=mix(mix(vec3f(.36,.413,.45),overcast,storm),vec3f(.32,.22,.21),dusk)*(.68+.38*key.r);
  let beam=key*(.14+.86*lit);
  let lather=foamLight(ambient,beam,mix(plumeTint,ambient,.5*breaking*storm),caps.x,caps.y,.14+.88*nl+.72*caps.w,back)*(1.-shadow*.62);
  // Bubbles scatter through the openings beneath the specular surface.
  let plume=plumeTint*(.42+.69*key*nl*lit+spill*.69)*caps.z;
  // Under a diffuse sky, grazing microfacets also see light from
  // beyond the central GGX lobe. Soften the grazing Fresnel limit
  // using the unresolved slope variance of both wind axes.
  let incidence=sqrt(pow(saturate(dot(n,v)),2.)+.15*dot(alpha,alpha));
  let diffuseF=.0204+.9796*pow(saturate(1.-incidence),5.);
  let reflectance=mix(spec.x,max(spec.x,diffuseF),young*storm);
  // Light crossing the upper metre of a compressed gale crest is
  // preferentially green. Even a grazing ray sees forward-scattered
  // light within that turbulent layer, above the deep-water reflection.
  let thin=exp(-path.y*1.24)*smoothstep(.11,.55,compression);
  let lip=spill*storm*thin*crest*broad*(.38+.62*roller.z);
  let glow=key*vec3f(.021,.58,.386)*lip;
  // Under cloud only thin, compressed crests transmit much skylight.
  // The deeper face keeps the softer reflection of the cloud deck.
  let squall=storm*spill;
  let window=thin*smoothstep(.61,.96,crest);
  let lightPath=mix(1.,.14+.53*window,squall);
  let bodyLight=deep+lightPath*(scatter+subsurface)+plume;
  let surface=(lightPath*glow+mix(bodyLight,reflected,reflectance)+disk*(1.-weight))*(1.-shadow*.69);
  // Exposed slopes see more of the luminous deck. Spent foam damps
  // the reflection immediately behind a breaking lip.
  let open=mix(1.,.91+.28*crest+.37*nl,breaking*storm);
  let water=surface*open*(1.-.58*spillShadow*saturate(amount))*(1.-gale*mix(.28,.23,young)*history*saturate(amount));
  // Hull wakes and touch disturbances retain their own bubble field.
  let mass=saturate(amount*local.w);
  // A foreshortened view through the marine layer has less air
  // near sea level. Preserve contrast when looking straight down.
  let range=length(eye.xz-p.xz);
  let optical=d*(1.-.32*breaking)*mix(.00138,.00056,smoothstep(.08,.54,v.y));
  let mist=hazeAmount*(1.-exp(-optical)*(1.-smoothstep(290.,690.,range)));
  let dx=dpdx(uv);
  let dy=dpdy(uv);
  if(mass<=.001){return mix(mix(water,lather,caps.x),haze,mist);}
  let wake=wakeFroth(dx,dy,uv-wind.xy*t*.12,mass,smoothstep(.33,1.,local.w),sun.xz,froth,smp);
  let pigment=foamLight(vec3f(.41,.51,.56),beam,plumeTint,wake.x,wake.y,.14+.86*nl,back)*(1.-shadow*.35);
  // Submerged air shares the hull shadow with the water above it.
  let entrained=mix(water,plumeTint*(.56+.78*nl*key)*(1.-shadow*.69),wake.z*.63);
  let color=mix(mix(entrained,lather,caps.x),pigment,wake.x);
  return mix(color,haze,mist);
}`,[lace,spilling,wgsl(waterSpecular),wgsl(foamLightWGSL),wgsl(wakeFrothWGSL)])

export interface BluewaterOptions extends SeaState, OceanGridOptions {
  /** Use two extra gravity-capillary FFTs. Defaults on at high spectral and mesh resolutions. */
  ripples?:boolean
  /** Vertex horizon trace against the two larger spectral patches. */
  waveShadows?:boolean
  /** False leaves the sky to the caller, with storm as the fallback atmosphere. */
  sky?:SkyStyle|false
  /** Low cloud base in storm lighting. Defaults to the bright marine horizon. */
  lowOvercast?:boolean
  /** Backlight through a moving rain front in storm lighting. */
  stormFront?:boolean
  /** Transport spilling whitewater and aeration across swell faces. */
  breakingWaves?:boolean
  /** Young breakers fragment into lace with finer downwind spray. Independent of fetch and wind. */
  seaAge?:'young'|'developed'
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
  return buildBluewater(scene,options).water
}

// Retain the pre-lighting slope node for material-plane GPU probes.
// Only the water object is part of the public factory result.
export function buildBluewater(scene:Scene,options:BluewaterOptions){
  assertWaterScene(scene)
  const {meshDensity=8,reflectionScale=.5}=options
  checkOceanGrid(meshDensity,reflectionScale)
  const young=options.seaAge==='young'
  const enabled=options.ripples??((options.size??256)>=256&&meshDensity>=6)
  const waves=waveBands(options,enabled)
  const live=bindLighting(options.lighting)
  const sample=environment(options.lighting,options.sky===false?scene:undefined)
  const time=uniform(0),foam=uniform(1)
  const direction=options.direction??.7,speed=options.windSpeed??10
  const map=frothTexture(),froth=texture(map)
  const wind=uniform(whitecapWind(direction,speed))
  const rollers=options.breakingWaves?createRollers(waves,wind):null
  const patch=positionGeometry.xz.add(cameraPosition.xz.mul(meshDensity).floor().div(meshDensity))
  const coords=varying(patch)
  const distance=patch.sub(cameraPosition.xz).length()
  const short=waves.bands[2]
  const moments=glintMoments(waves.bands)
  const filter=glintFilter({uv:coords,p:positionWorld,eye:cameraPosition,
    params:uniform(moments),slip:young?wind.z.smoothstep(.38,.52):float(0),density:float(short.size/short.length)}) as Node<'vec2'>
  // Resolve the same displaced surface at the grid and at the lip root.
  function displace(q:Node<'vec2'>,range:Node<'float'>){
    return waves.bands.map(({shape,size,length})=>{
      const lod=range.div(length*.35).max(Math.max(1,size/(length*meshDensity))).log2()
      return texture(shape,q.div(length).add(.5/size)).level(lod).xyz
    })
  }
  const localAt=options.interaction?createLocalSampler(options.interaction):null
  function surfaceAt(q:Node<'vec2'>,offset:ReturnType<typeof displace>){
    const base=vec3(q.x,float(0),q.y).add(offset[0],offset[1],offset[2])
    const disturbance=localAt?localAt(base.xz):vec4(0)
    return {base:base.add(vec3(0,disturbance.x,0)),disturbance}
  }
  const offset=displace(patch,distance)
  // The normal represents the full filtered derivative, so it does not
  // add a bump on top of the displaced triangle's geometric normal.
  const [a,b,c]=waves.bands.map(({slope,size,length})=>{
    const level=filter.x.sub(Math.log2(length/short.length)).max(0)
    return texture(slope,coords.div(length).add(.5/size)).level(level)
  })
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const {base,disturbance}=surfaceAt(patch,offset)
  material.positionNode=base
  const args={p:positionWorld,eye:cameraPosition,a,b,c,local:varying(disturbance)}
  const table=slopeLoss(waves.bands,direction)
  const lossAt=(level:Node<'float'>)=>texture(table,vec2(level.add(.5).div(16),.5)).level(float(0))
  const grain=enabled||young||rollers?foamStructure():null
  const ripples=enabled?createRipplePair(speed,direction,short.size===512?512:256,options.fetch??100000):null
  const budget=slopeBudget(waves.bands,speed)
  function smallWaves(){
    if(ripples){
      const range=cameraPosition.sub(positionWorld).length()
      // The two ripple grids are disjoint. Only variance below their
      // cutoff remains available for the analytic capillary packet.
      const residual=Math.max(0,budget.rms**2-ripples.energy)
      const capillary=closeRipples(coords,time,wind,range,float(Math.sqrt(residual))) as Node<'vec3'>
      const detail=ripples.sample(coords,range.smoothstep(6,24).mul(-.6).add(1)).add(capillary)
      return {fine:rollers?detail.xy.mul(1.22):detail.xy,fineLoss:detail.z.mul(vec2(.59,.41)).mul(rollers?1.49:1)}
    }
    // The cheaper path reuses a scaled copy of the short band.
    const scale=3.27
    const uv=coords.sub(wind.xy.mul(time).mul(.42)).add(b.xy.mul(.13))
    const lod=filter.y.mul(scale*short.size/short.length).max(1).log2()
    const fine=texture(short.slope,uv.mul(scale/short.length).add(.5/short.size)).level(lod)
    return {fine:fine.xy,fineLoss:lossAt(lod).zw}
  }
  const extra=live?.roughness??float(0)
  const floorVariance=extra.mul(extra).add(ripples ? .00024 : .0002+.39*moments.z)
  const slope=gloss({uv:coords,a,b,c,local:args.local,loss:lossAt(filter.x),...smallWaves(),fft:float(Number(enabled)),
    wind,t:time,pixel:filter.y,floorVariance,chop:float(enabled?budget.weight:1)}) as Node<'vec4'>
  const normal=normalAt({p:positionWorld,eye:cameraPosition,slope:slope.xy}) as Node<'vec3'>
  const along=normal.cross(vec3(wind.x,0,wind.y)).normalize().cross(normal)
  const across=normal.cross(along)
  const view=cameraPosition.sub(positionWorld).normalize()
  const projected=vec2(view.dot(along),view.dot(across)).mul(slope.zw)
  const spread=projected.length().add(view.dot(normal).mul(slope.zw.length().mul(.5)))
  const {sky,sample:clouds}=filteredOceanSky({style:options.sky===false?'storm':options.sky,lighting:options.lighting,lowOvercast:options.lowOvercast,stormFront:options.stormFront})
  if(options.sky!==false)scene.add(sky.mesh)
  const lip=rollers?createLip(waves,wind,time,sky.sun,sky.sunColor.rgb,live?foam.mul(live.foam):foam,map,q=>{
    const displacement=displace(q,q.sub(cameraPosition.xz).length())
    return {base:surfaceAt(q,displacement).base,chop:displacement[1]}
  },options.mask):null
  if(lip)scene.add(lip.mesh)
  const wetLens=rollers?createWetLens(q=>surfaceAt(q,displace(q,q.sub(cameraPosition.xz).length())).base,map,options.mask):null
  if(wetLens)scene.add(wetLens.mesh)
  const drift=options.spray===false?undefined:createSpindrift(scene,waves,direction,speed,sky,young,rollers?{field:rollers.field,map}:undefined)
  // The planar hull depth mask is often half resolution.
  // Project with a broader slope footprint so a capillary cannot switch
  // the entire reflection on and off as it crosses a depth edge.
  const hullBase=a.xy.add(b.xy).sub(args.local.yz).add(c.xy.mul(.53))
  const hullSlope=ripples?mix(hullBase,slope.xy,.42):hullBase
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
    uv:patch,here:offset[0].add(offset[1]),
    sun:sky.sun,range:distance,swell,chop:texture(waves.bands[1].shape),smp:swell,
  }) as Node<'vec2'>):vec2(1,0)
  const storm=live?.key?float(0):sky.storm
  const rollAt=(q:Node<'vec2'>)=>texture(rollers!.field,q.add(.5).div(512)).depth(float(0)).level(float(0))
  const roller=rollers?rollAt(coords):vec4(0)
  const drained=rollers?texture(rollers.field,coords.div(64).add(.5/512)).depth(float(1)).level(float(0)).xy:vec2(0)
  const spillShadow=rollers?rollAt(coords.add(sky.sun.xz.mul(1.6))).x.sub(roller.x).max(0):float(0)
  material.colorNode=light({...args,path,uv:coords,roller,drained,spillShadow,spill:float(Number(!!rollers)),alpha:slope.zw,n:normal,sky:reflection(),
    froth,smp:froth,cells:grain?texture(grain):froth,plumeTint:live?.scatter??mix(vec3(.105,.192,.18),rollers?vec3(.043,.23,.216):young?vec3(.14,.18,.18):vec3(.066,.22,.235),storm),
    deepColor:live?.deep??vec3(.008,.031,.041),
    // RGB beam attenuation in inverse metres for clear offshore water.
    // Storm bubbles contribute locally via plumeTint and foam coverage.
    extinction:live?.absorption?.rgb??mix(vec3(.43,.15,.108),vec3(1.28,.39,.31),storm),
    scattering:live?.scatter?.rgb??mix(vec3(.052,.17,.163),vec3(.03,.51,.37),storm),
    hazeAmount:presetHaze(),
    shadow:options.shadow?vessel.shadow.max(options.shadow(positionWorld).clamp(0,1)):vessel.shadow,
    weight:vessel.weight,mirror:vessel.rgb,sun:sky.sun,
    haze:sample?sample(positionWorld.sub(cameraPosition).normalize()):sky.haze(positionWorld.sub(cameraPosition)),
    storm,young:float(Number(young)),key:sky.sunColor,t:time,amount:live?foam.mul(live.foam):foam,wind,hs:uniform(waves.significantHeight)}) as Node<'vec3'>
  if(options.mask)material.maskNode=options.mask(positionWorld)
  const mesh=new Mesh(offshoreGrid(meshDensity),material)
  mesh.frustumCulled=false
  mesh.name='Spectral ocean'
  if(vessel.mirror)mesh.add(vessel.mirror.target)
  scene.add(mesh)
  let disposed=false
  const eye=new Vector3()
  const water={
    mesh,waves,sky,foam,setVessel:vessel.set,
    get time(){return time.value},
    /** Prepare spray culling and gale lens contact after placing the camera.
     * Call once per view before drawing. A horizontal mirror can reuse the culling. */
    prepare(renderer:WebGPURenderer,camera:Camera){
      if(disposed)throw Error('Bluewater disposed')
      assertWaterRenderer(renderer)
      drift?.prepare(renderer,camera.getWorldPosition(eye))
      wetLens?.prepare(camera)
    },
    update(renderer:WebGPURenderer,t:number,{spray=true,foam:amount}:{spray?:boolean;foam?:number}={}){
      if(disposed)throw Error('Bluewater disposed')
      assertWaterRenderer(renderer)
      if(amount!==undefined&&(!Number.isFinite(amount)||amount<0))throw RangeError('Invalid foam amount')
      waves.update(renderer,t)
      rollers?.update(renderer,t)
      ripples?.update(renderer,t)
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
      grain?.dispose()
      table.dispose()
      vessel.dispose()
      lip?.dispose()
      wetLens?.dispose()
      drift?.dispose()
      sky.dispose()
      rollers?.dispose()
      ripples?.dispose()
      waves.dispose()
    },
  }
  return {water,slope}
}
