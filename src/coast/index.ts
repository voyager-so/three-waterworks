import {coastRoller} from './roller.js'
import {contact,lean,lip} from './front.js'
import {shoreOptics} from './optics.js'
import {Mesh,MeshBasicNodeMaterial,PlaneGeometry,Vector3,Vector4,type Node,type Scene,type WebGPURenderer} from 'three/webgpu'
import {cameraPosition,float,mix,positionGeometry,positionWorld,storage,texture,uint,uniform,varying,vec3,vec4,vertexIndex,wgslFn} from 'three/tsl'
import {bindLighting,crestMedium,environment,lightDroplets,presetHaze} from '../lighting.js'
import {riverLevelWGSL} from '../river-surface.js'
import {frothTexture} from '../spectral/froth.js'
import {coastField,displacement,type CoastOptions,type CoastTerrain} from './field.js'
import {coastSpray} from './spray.js'
import {coastNormal,coastShade} from './shade.js'

export type {CoastOptions,CoastTerrain}

export interface CoastInputs {
  foam?:number
  spray?:boolean
}

type CoastSetup=CoastOptions&{terrain:CoastTerrain;swell?:number}

export function createCoast(scene:Scene,terrain:CoastTerrain|CoastSetup,options:CoastOptions={}){
  if('terrain' in terrain){
    options={...terrain,swellScale:terrain.swellScale??terrain.swell}
    terrain=terrain.terrain
  }
  const live=bindLighting(options.lighting)
  const sampleSky=environment(options.lighting,scene)
  const field=coastField(terrain,options)
  const {size,dx,half,waves,state,air,wetness,tick,sea}=field
  const sun=live?.sun??uniform(new Vector3(-.52,.57,-.853).normalize())
  const amount=uniform(1),time=uniform(0),map=frothTexture(),froth=texture(map)
  // The steep face has its own projection, so isotropic mips suffice
  // for the water pass even when the underlying XZ footprint is long.
  map.anisotropy=1
  const high=options.quality==='high'||options.quality==='full'||!options.quality
  const apron=high?64:44,width=size+2*apron
  const geometry=new PlaneGeometry(1,1,width-1,width-1)
  const pos=geometry.attributes.position
  function axis(x:number){
    const d=x-(width-1)*.5
    return d*dx+Math.sign(d)*665*(Math.max(0,Math.abs(d)-(size-1)*.5)/apron)**3
  }
  for(let i=0;i<width*width;i++)pos.setXYZ(i,axis(i%width),0,axis(Math.floor(i/width)))
  const x=float(vertexIndex.mod(uint(width))).sub(apron).clamp(0,size-1)
  const z=float(vertexIndex.div(uint(width))).sub(apron).clamp(0,size-1)
  const i=uint(x.add(z.mul(size)))
  const water=storage(state,'vec4').toReadOnly(),labels=storage(air,'vec4').toReadOnly()
  const at=(u:number,v:number)=>water.element(uint(x.add(u).clamp(0,size-1).add(z.add(v).clamp(0,size-1).mul(size))))
  const cell=water.element(i),p=positionGeometry.xz
  const grid=uniform(new Vector4(size,size,dx,0))
  const level=wgslFn(riverLevelWGSL)({p,grade:0,grid,c:cell,w:at(-1,0),e:at(1,0),
    n:at(0,-1),s:at(0,1),ne:at(1,-1),sw:at(-1,1)}) as Node<'vec4'>
  const bank=contact(level,cell,at(-1,0),at(1,0),at(0,-1),at(0,1),float(dx)) as Node<'vec4'>
  let section=wgslFn(`fn coastSection(p:vec2f,t:f32,s:vec4f)->vec4f{
    let r=max(abs(p.x),abs(p.y));
    if(r<=${half.toFixed(1)}){return s;}
    let wave=coastSea(p,t);
    let slope=vec2f(coastSea(p+vec2f(.06,0.),t).x-wave.x,coastSea(p+vec2f(0.,.06),t).x-wave.x)/.06;
    return mix(s,vec4f(wave.x,slope,3.2+wave.x),smoothstep(${half.toFixed(1)},${(half+1).toFixed(1)},r));
  }`,[sea])(p,time,bank) as Node<'vec4'>
  // Don't extrude the clamped boundary tracer across the far sea.
  const fade=p.abs().x.max(p.abs().y).smoothstep(half-2,half).oneMinus()
  const trail=labels.element(i).mul(fade)
  const material=new MeshBasicNodeMaterial({transparent:true,alphaTest:.005})
  if(waves){
    // A single continuous mesh. Crossfade XYZ and derivatives together,
    // reaching the unmodified FFT surface over the forcing strip.
    const outer=p.x.abs().max(p.y.abs()).smoothstep(half,half+1)
    const weight=cell.w.negate().smoothstep(1.95,3.19).max(outer)
    // Derivative of the cubic apron expansion. Only filter beyond the
    // grid so the final row still samples the exact forcing texels.
    const edge=p.x.abs().max(p.y.abs()).sub(half).max(0)
    const spacing=edge.div(665).pow(2/3).mul(3*665/apron)
    const shape=displacement(waves,p,spacing)
    const slopes=waves.bands.map(({slope,length,size})=>{
      const lod=spacing.mul(size/length).max(1).log2()
      return texture(slope,p.div(length).add(.5/size)).level(lod).xy
    })
    const gradient=slopes[0].add(slopes[1]).add(slopes[2]).negate()
    const depth=mix(cell.w.negate(),float(3.2),outer)
    section=mix(bank,vec4(shape.y,gradient,depth.add(shape.y)),weight)
    const inner=lean(p,bank,cell,trail,fade,time) as Node<'vec3'>
    material.positionNode=mix(inner,vec3(p.x,0,p.y).add(shape),weight)
  }else{
    material.positionNode=lean(p,section,cell,trail,fade,time) as Node<'vec3'>
  }
  const args={p:positionWorld,s:varying(section),t:time,froth,smp:froth}
  const normal=coastNormal(args) as Node<'vec3'>
  const ray=positionWorld.sub(cameraPosition).normalize().reflect(normal)
  const sky=sampleSky?.(ray)??mix(vec3(.65,.84,.98),vec3(.088,.32,.67),ray.y.smoothstep(0,.59))
  const optics=high?shoreOptics(normal,ray,sky,args.s.w,field):undefined
  const bankSlope=at(1,0).w.sub(at(-1,0).w).abs().max(at(0,1).w.sub(at(0,-1).w).abs()).div(2*dx)
  const envelope=wgslFn(`fn coastEnvelope(p:vec2f,t:f32)->vec2f{return coastLip(p,t);}`,[lip])
  // Integrate the fraction below the moving surface along the solar
  // ray. Only steep faces use this short trace. The solver grid is in
  // metres before lean, so start at the unshifted column.
  const wet=(distance:number)=>{
    const q=p.add(sun.xz.mul(distance)).add(half).div(dx).round().clamp(0,size-1)
    const tap=water.element(uint(q.x.add(q.y.mul(size))))
    const gap=tap.x.add(tap.w).sub(cell.x.add(cell.w)).sub(sun.y.mul(distance))
    return gap.smoothstep(-dx,dx).mul(tap.x.smoothstep(0,dx))
  }
  const travel=varying(wet(.24).mul(.48).add(wet(.78).mul(.6)).add(wet(1.62).mul(1.08)))
  const shade=coastShade({...args,eye:cameraPosition,a:varying(trail),n:normal,sky:optics?.reflection??sky,sun,
    lip:varying(envelope(p,time) as Node<'vec2'>),travel,...crestMedium(options.lighting),
    bottom:optics?.bed??vec4(0,0,0,-1),bank:varying(bankSlope),
    key:live?.key?.rgb??vec3(1),deep:live?.deep?.rgb??vec3(.004,.057,.091),
    scatter:live?.scatter?.rgb??vec3(.046,.35,.274),absorption:live?.absorption?.rgb??vec3(.86,.41,.24),
    amount:live?amount.mul(live.foam):amount,rough:live?.roughness??float(0),fog:presetHaze()}) as Node<'vec4'>
  material.colorNode=shade.rgb
  material.opacityNode=shade.w
  const mesh=new Mesh(geometry,material)
  mesh.name='Coast'
  mesh.renderOrder=-100
  mesh.frustumCulled=false
  scene.add(mesh)
  const spray=coastSpray(scene,field,time,high?512:options.quality==='medium'?224:128)
  lightDroplets(spray.mesh.material,options.lighting,sun)
  const roller=high?coastRoller(scene,field,sun,live?.key?.rgb??vec3(1),live?amount.mul(live.foam):amount):undefined
  const film=storage(wetness,'float').toReadOnly()
  function history(point:Node<'vec2'>,air:boolean){
    const q=point.add(half).div(dx).clamp(0,size-1)
    const tap=(u:number,v:number)=>{
      const at=uint(q.x.floor().add(u).min(size-1).add(q.y.floor().add(v).min(size-1).mul(size)))
      return air?labels.element(at).x:film.element(at)
    }
    const value=mix(mix(tap(0,0),tap(1,0),q.x.fract()),mix(tap(0,1),tap(1,1),q.x.fract()),q.y.fract())
    return value.mul(point.x.abs().max(point.y.abs()).smoothstep(half-1,half).oneMinus())
  }
  let disposed=false
  return {
    mesh,size,span:half*2,waves,foam:amount,sun,
    get time(){return tick.value},
    spray:spray.mesh,
    step(renderer:WebGPURenderer,dt:number){
      field.step(renderer,dt,r=>{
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
    wetnessAt:(point:Node<'vec2'>)=>history(point,false),
    /** Bubbles left on the drainage film. Use on exposed terrain only. */
    residueAt:(point:Node<'vec2'>)=>history(point,true).mul(live?amount.mul(live.foam):amount),
    dispose(){
      if(disposed)return
      disposed=true
      mesh.removeFromParent()
      roller?.dispose();optics?.dispose()
      geometry.dispose();material.dispose();map.dispose();spray.dispose();field.dispose()
    },
  }
}
