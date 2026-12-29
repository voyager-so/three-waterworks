import {rippleCaustics} from '../detail/caustics.js'
import {rippleSet} from '../detail/ripples.js'
import {foamStructure} from '../detail/foam-structure.js'
import {barrelBed,barrelField,barrelLight,barrelNormal} from './barrel.js'
import {fallingFilm} from './curtain.js'
import {coastRoller} from './roller.js'
import {contact,lean,lip} from './front.js'
import {createCarriedFoam} from '../carried-foam.js'
import {swashLift,swashFront} from './swash.js'
import {shoreOptics} from './optics.js'
import {Mesh,MeshBasicNodeMaterial,PlaneGeometry,Vector3,Vector4,type Node,type Scene,type WebGPURenderer} from 'three/webgpu'
import {cameraPosition,float,mix,positionGeometry,positionWorld,storage,texture,uint,uniform,varying,vec3,vec4,vertexIndex,wgslFn} from 'three/tsl'
import {bindLighting,crestMedium,environment,lightDroplets,presetHaze} from '../lighting.js'
import {riverLevelWGSL} from '../river-surface.js'
import {frothTexture} from '../spectral/froth.js'
import {coastField,displacement,type CoastOptions,type CoastTerrain} from './field.js'
import {coastSpray} from './spray.js'
import {coastNormal,coastShade,capillary,shortTile,longTile} from './shade.js'

export type {CoastOptions,CoastTerrain}

export interface CoastInputs {
  foam?:number
  spray?:boolean
}

type CoastSetup=CoastOptions&{terrain:CoastTerrain;swell?:number}
type Coast=ReturnType<typeof buildCoast>
type FlatGrid={barrel?:false}

// Preserve PlaneGeometry for callers that don't opt into adaptive tiles.
export function createCoast(scene:Scene,terrain:CoastTerrain|(CoastSetup&FlatGrid),options?:CoastOptions&FlatGrid):Coast&{mesh:Mesh<PlaneGeometry,MeshBasicNodeMaterial>}
export function createCoast(scene:Scene,terrain:CoastTerrain|CoastSetup,options?:CoastOptions):Coast
export function createCoast(scene:Scene,terrain:CoastTerrain|CoastSetup,options?:CoastOptions){
  return buildCoast(scene,terrain,options)
}

function buildCoast(scene:Scene,terrain:CoastTerrain|CoastSetup,options:CoastOptions={}){
  if('terrain' in terrain){
    options={...terrain,swellScale:terrain.swellScale??terrain.swell}
    terrain=terrain.terrain
  }
  const live=bindLighting(options.lighting)
  const sampleSky=environment(options.lighting,scene)
  const field=coastField(terrain,options)
  const {size,dx,half,waves,state,air,wetness,tick,sea,datum}=field
  const sun=live?.sun??uniform(new Vector3(-.52,.57,-.853).normalize())
  const amount=uniform(1),time=uniform(0),map=frothTexture(),froth=texture(map)
  // The steep face has its own projection, so isotropic mips suffice
  // for the water pass even when the underlying XZ footprint is long.
  map.anisotropy=1
  const quality=options.quality??'high'
  const high=quality!=='medium'&&quality!=='low'
  const tidal=options.level!==undefined
  const {shorebreak}=field
  const patches=quality==='low'?undefined:createCarriedFoam(state,air,{width:size,height:size,dx},quality,map,tidal?'tide':'film')
  const apron=high?64:44,width=size+2*apron
  const barrel=high&&options.barrel?barrelField(field,apron):undefined
  const refined=barrel?.grid
  const geometry=refined?.geometry??new PlaneGeometry(1,1,width-1,width-1)
  const pos=geometry.attributes.position
  function axis(x:number){
    const d=x-(width-1)*.5
    return d*dx+Math.sign(d)*665*(Math.max(0,Math.abs(d)-(size-1)*.5)/apron)**3
  }
  if(!refined)for(let i=0;i<width*width;i++)pos.setXYZ(i,axis(i%width),0,axis(Math.floor(i/width)))
  const x=float(vertexIndex.mod(uint(width))).sub(apron).clamp(0,size-1)
  const z=float(vertexIndex.div(uint(width))).sub(apron).clamp(0,size-1)
  const i=uint(x.add(z.mul(size)))
  const water=barrel?.water??storage(state,'vec4').toReadOnly(),labels=storage(air,'vec4').toReadOnly()
  const at=(u:number,v:number)=>refined?.sample(water,u,v)??water.element(uint(x.add(u).clamp(0,size-1).add(z.add(v).clamp(0,size-1).mul(size))))
  const cell=refined?.sample(water)??water.element(i),p=refined?.p??positionGeometry.xz
  const grid=uniform(new Vector4(size,size,dx,0))
  const level=wgslFn(riverLevelWGSL)({p,grade:0,grid,c:cell,w:at(-1,0),e:at(1,0),
    n:at(0,-1),s:at(0,1),ne:at(1,-1),sw:at(-1,1)}) as Node<'vec4'>
  const bank=contact(level,cell,at(-1,0),at(1,0),at(0,-1),at(0,1),float(dx)) as Node<'vec4'>
  let section=wgslFn(`fn coastSection(p:vec2f,t:f32,s:vec4f,datum:f32)->vec4f{
    let r=max(abs(p.x),abs(p.y));
    if(r<=${half.toFixed(1)}){return s;}
    let wave=coastSea(p,t);
    let slope=vec2f(coastSea(p+vec2f(.06,0.),t).x-wave.x,coastSea(p+vec2f(0.,.06),t).x-wave.x)/.06;
    return mix(s,vec4f(datum+wave.x,slope,3.2+datum+wave.x),smoothstep(${half.toFixed(1)},${(half+1).toFixed(1)},r));
  }`,[sea])(p,time,bank,datum) as Node<'vec4'>
  // Don't extrude the clamped boundary tracer across the far sea.
  const fade=p.abs().x.max(p.abs().y).smoothstep(half-2,half).oneMinus()
  const trail=(refined?.sample(labels)??labels.element(i)).mul(fade)
  const material=new MeshBasicNodeMaterial({transparent:true,alphaTest:.005})
  // Crest lean and scattering use height above the moving reference
  // surface. Optics and collision stay in world space.
  const offset=vec3(0,datum,0)
  const bankSlope=at(1,0).w.sub(at(-1,0).w).abs().max(at(0,1).w.sub(at(0,-1).w).abs()).div(2*dx)
  // A forward throw at the back of a steep rock can project a column
  // across its summit. Keep the stage and let the solver split the bore.
  const throwWeight=fade.mul(bankSlope.smoothstep(.48,1.3).oneMinus())
  const surface=(s:Node<'vec4'>)=>{
    if(options.level===undefined)return lean(p,s,cell,trail,throwWeight,time) as Node<'vec3'>
    // A still pool above the falling sea is not a wave crest. Suppress
    // the cosmetic lift on flat water even at large stage differences.
    const crest=s.x.sub(datum).mul(s.yz.length().smoothstep(.012,.16))
    const point=lean(p,vec4(crest,s.yzw),cell,trail,throwWeight,time) as Node<'vec3'>
    return point.add(vec3(0,s.x.sub(crest),0))
  }
  if(waves){
    // A single continuous mesh. Crossfade XYZ and derivatives together,
    // reaching the unmodified FFT surface over the forcing strip.
    const outer=p.x.abs().max(p.y.abs()).smoothstep(half,half+1)
    const weight=options.level!==undefined?outer:cell.w.negate().smoothstep(1.95,3.19).max(outer)
    // Derivative of the cubic apron expansion. Only filter beyond the
    // grid so the final row still samples the exact forcing texels.
    const edge=p.x.abs().max(p.y.abs()).sub(half).max(0)
    const spacing=edge.div(665).pow(2/3).mul(3*665/apron)
    const shape=displacement(waves,p,spacing).add(offset)
    const slopes=waves.bands.map(({slope,length,size})=>{
      const lod=spacing.mul(size/length).max(1).log2()
      return texture(slope,p.div(length).add(.5/size)).level(lod).xy
    })
    const gradient=slopes[0].add(slopes[1]).add(slopes[2]).negate()
    const depth=mix(cell.w.negate(),float(3.2),outer)
    section=mix(bank,vec4(shape.y,gradient,depth.add(shape.y)),weight)
    const inner=surface(bank)
    material.positionNode=mix(inner,vec3(p.x,0,p.y).add(shape),weight)
  }else{
    material.positionNode=surface(section)
  }
  const curl=barrel?.surface(material.positionNode as Node<'vec3'>,fade,at)
  if(curl)material.positionNode=curl.position
  const lift=high?swashLift(section.w,cell,trail.x) as Node<'float'>:undefined
  if(lift)material.positionNode=(material.positionNode as Node<'vec3'>).add(vec3(0,lift,0))
  const args={p:positionWorld,s:varying(section),t:time,froth,smp:froth}
  const {windSpeed,direction}=field
  const ultra=options.quality==='ultra'
  const sizeFFT=ultra?512:256
  const ripples=options.quality==='low'?undefined:rippleSet(high?sizeFFT:128,[
    {tile:shortTile,windSpeed,direction},
    ...high?[{tile:longTile,windSpeed,direction:direction+Math.atan2(.6,.8)}]:[],
  ])
  const [small,large]=ripples?.maps??[]
  // Rotate the second lattice (and its incoming sunlight) by the
  // same angle used to rotate world coordinates in the sampler.
  const local=vec3(sun.x.mul(.8).sub(sun.z.mul(.6)),sun.y,sun.z.mul(.8).add(sun.x.mul(.6)))
  const focus=small&&large?[
    rippleCaustics(small,sun,ultra?384:256),
    rippleCaustics(large,local,ultra?512:shorebreak?256:320),
  ]:undefined
  const lightPasses=focus?.flatMap(layer=>layer.passes)
  const flow=varying(cell.yz.div(cell.x.max(.02)).mul(fade))
  const slip=flow.mul(-.084).div(flow.length().mul(.34).add(1))
  const short=small?texture(small.slope):undefined,long=large?texture(large.slope):undefined
  const cap=small&&short?capillary(small,large)(positionWorld,args.s,slip,short,short,long??short,long??short) as Node<'vec4'>:undefined
  // At grazing angles the short waves filter out first. Keep a broader
  // travelling slope across the swell until it runs onto dry land.
  const lod=positionWorld.sub(cameraPosition).length().mul(.43).max(1).log2()
  const bend=shorebreak?texture(map,positionWorld.xz.add(slip).mul(.34).sub(time.mul(.097))).level(lod).xy.sub(.5)
    .mul(args.s.w.smoothstep(.021,.28)).mul(.39):undefined
  const original=bend&&cap?cap.xyz.add(vec3(bend.x,0,bend.y)).normalize():cap?.xyz??coastNormal(args) as Node<'vec3'>
  const baseNormal=curl?barrelNormal(positionWorld,args.s,original,curl.weight,curl.section,curl.metric) as Node<'vec3'>:original
  const front=high?swashFront(positionWorld.xz,args.s.w,baseNormal,flow,varying(trail.x),time,froth,froth) as Node<'vec4'>:undefined
  const normal=front?.xyz??baseNormal
  const ray=positionWorld.sub(cameraPosition).normalize().reflect(normal)
  const sky=sampleSky?.(ray)??mix(vec3(.65,.84,.98),vec3(.088,.32,.67),ray.y.smoothstep(0,.59))
  const optics=high?shoreOptics(normal,ray,sky,args.s.w,field):undefined
  const envelope=wgslFn(`fn coastEnvelope(p:vec2f,t:f32)->vec2f{return coastLip(p,t);}`,[lip])
  // Integrate the fraction below the moving surface along the solar
  // ray. Only steep faces use this short trace. The solver grid is in
  // metres before lean, so start at the unshifted column.
  const towardSun=(distance:number)=>{
    const q=p.add(sun.xz.mul(distance)).add(half).div(dx).round().clamp(0,size-1)
    return water.element(uint(q.x.add(q.y.mul(size))))
  }
  const wet=(distance:number)=>{
    const tap=towardSun(distance)
    const gap=tap.x.add(tap.w).sub(cell.x.add(cell.w)).sub(sun.y.mul(distance))
    return gap.smoothstep(-dx,dx).mul(tap.x.smoothstep(0,dx))
  }
  const travel=varying(wet(.24).mul(.48).add(wet(.78).mul(.6)).add(wet(1.62).mul(1.08)))
  // Include dry occluders, which never contribute to the crest path.
  // Project a soft terrain shadow onto the entry surface at grid rate.
  const visible=(distance:number)=>cell.x.add(cell.w).add(sun.y.mul(distance))
    .sub(towardSun(distance).w).smoothstep(-dx,dx)
  const tile=barrel||shorebreak?foamStructure():undefined
  if(tile&&shorebreak)tile.anisotropy=1
  const cells=tile&&texture(tile)
  const near=focus&&texture(focus[0].map),far=focus&&texture(focus[1].map)
  const carried:Record<string,Node>=patches?{columnXZ:varying(p),region:patches.region,field:patches.map,linear:patches.map}:{}
  if(shorebreak&&cells)Object.assign(carried,{cells,linearCells:cells})
  const detail:Record<string,Node>=near&&far?{
    near,far,lightSampler:near,slip,
    contactDepth:front!.w.add(optics!.depth.sub(args.s.w).sub(varying(lift!)).mul(.36)),
    sunlight:varying(visible(.64).min(visible(1.36)).min(visible(2.74)).min(visible(5.54))),
  }:{}
  const bubbles=varying(trail)
  const a=curl?bubbles.mul(vec4(curl.weight.mul(-.36).add(1),1,1,curl.weight.mul(-.18).add(1))):bubbles
  const mass=curl?curl.wake.x.smoothstep(.035,.54).mul(.49).max(curl.wake.y.mul(.32)):float(0)
  const frothy=curl?vec4(a.x.max(mass),a.yz,a.w.mul(mass.mul(-1.61).add(1))):a
  const localPoint=(point:Node<'vec3'>)=>options.level===undefined?point:point.sub(offset)
  const shade=coastShade(high,!!barrel,!!patches,direction,tidal,shorebreak)({...args,...detail,...carried,p:localPoint(positionWorld),eye:localPoint(cameraPosition),a:frothy,n:normal,sky:optics?.reflection??sky,sun,
    lip:varying(envelope(p,time) as Node<'vec2'>),travel,...crestMedium(options.lighting),
    bottom:curl&&optics?barrelBed(optics.bed,positionWorld,cameraPosition,curl.section,curl.weight):optics?.bed??vec4(0,0,0,-1),
    bank:varying(bankSlope),
    key:live?.key?.rgb??vec3(1),deep:live?.deep?.rgb??vec3(.004,.057,.091),
    scatter:live?.scatter?.rgb??vec3(.046,.35,.274),absorption:live?.absorption?.rgb??vec3(.86,.41,.24),
    amount:live?amount.mul(live.foam):amount,rough:(live?.roughness??float(0)).add(cap?.w??0),fog:barrel?presetHaze().mul(.43):presetHaze()}) as Node<'vec4'>
  const lipLight=curl&&barrel&&cells?barrelLight(shade.rgb,normal,curl.weight,curl.section,curl.metric,positionWorld,live?.key?.rgb??vec3(1),sun,
    cameraPosition,time,live?amount.mul(live.foam):amount,barrel.axis,shorebreak?curl.wake.mul(.21):curl.wake,froth,froth,cells,cells) as Node<'vec4'>:undefined
  material.colorNode=lipLight?.rgb??shade.rgb
  material.opacityNode=lipLight?shade.w.mul(lipLight.w):shade.w
  const mesh=new Mesh(geometry,material)
  const filmEdge=barrel?fallingFilm(field,barrel,map,sun,live?.key?.rgb??vec3(1),live?amount.mul(live.foam):amount):undefined
  if(filmEdge)mesh.add(filmEdge.mesh)
  mesh.name='Coast'
  // These maps are lighting inputs. Generate them once per draw time,
  // even when several fixed steps precede the frame.
  if(ripples)mesh.onBeforeRender=(renderer,_scene,camera)=>{
    const gpu=renderer as unknown as WebGPURenderer
    patches?.resolve(gpu,camera)
    refined?.prepare(gpu,camera,mesh.matrixWorld)
    filmEdge?.update(gpu)
    ripples.update(gpu,time.value)
    if(lightPasses)gpu.compute(lightPasses)
  }
  mesh.renderOrder=-100
  mesh.frustumCulled=false
  scene.add(mesh)
  const batch=shorebreak?(high?192:128):high?512:options.quality==='medium'?224:128
  const spray=coastSpray(scene,field,time,batch,barrel,shorebreak?{lighting:options.lighting,sun,ultra}:undefined)
  if(!shorebreak)lightDroplets(spray.mesh.material,options.lighting,sun)
  const roller=high||shorebreak?coastRoller(scene,field,sun,live?.key?.rgb??vec3(1),live?amount.mul(live.foam):amount,barrel,shorebreak):undefined
  const film=storage(wetness,'float').toReadOnly()
  function history(point:Node<'vec2'>,channel:'air'|'wet'|'depth'){
    const q=point.add(half).div(dx).clamp(0,size-1)
    const tap=(u:number,v:number)=>{
      const at=uint(q.x.floor().add(u).min(size-1).add(q.y.floor().add(v).min(size-1).mul(size)))
      return channel==='depth'?water.element(at).x:channel==='air'?labels.element(at).x:film.element(at)
    }
    const value=mix(mix(tap(0,0),tap(1,0),q.x.fract()),mix(tap(0,1),tap(1,1),q.x.fract()),q.y.fract())
    return value.mul(point.x.abs().max(point.y.abs()).smoothstep(half-1,half).oneMinus())
  }
  let disposed=false
  return {
    mesh,size,span:half*2,waves,foam:amount,sun,
    get level(){return datum.value},setLevel:field.setLevel,
    get time(){return tick.value},
    spray:spray.mesh,
    step(renderer:WebGPURenderer,dt:number){
      field.step(renderer,dt,r=>{
        patches?.step(r,Math.round(tick.value*60))
        barrel?.step(r)
        spray.step(r)
        roller?.step(r)
      })
      time.value=tick.value
    },
    update(_renderer:WebGPURenderer,t:number,{spray:enabled,foam}:CoastInputs={}){
      if(disposed)throw Error('Coast disposed')
      if(!Number.isFinite(t))throw RangeError('Invalid coast time')
      if(foam!==undefined&&(!Number.isFinite(foam)||foam<0))throw RangeError('Invalid foam amount')
      time.value=t
      if(enabled!==undefined)spray.mesh.visible=enabled
      if(foam!==undefined)amount.value=foam
    },
    sample:field.sample,splash:field.splash,
    /** Bilinear wetness node for a terrain material, in world XZ. */
    wetnessAt:(point:Node<'vec2'>)=>history(point,'wet'),
    /** Solver depth in metres for masking submerged terrain highlights. */
    depthAt:(point:Node<'vec2'>)=>history(point,'depth'),
    /** Bubbles left on the drainage film. Use on exposed terrain only. */
    residueAt:(point:Node<'vec2'>)=>history(point,'air').mul(live?amount.mul(live.foam):amount),
    dispose(){
      if(disposed)return
      disposed=true
      mesh.removeFromParent()
      focus?.forEach(layer=>layer.dispose())
      ripples?.dispose()
      roller?.dispose();optics?.dispose();tile?.dispose();patches?.dispose()
      filmEdge?.dispose();barrel?.dispose()
      geometry.dispose();material.dispose();map.dispose();spray.dispose();field.dispose()
    },
  }
}
