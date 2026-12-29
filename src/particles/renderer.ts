import {
  CustomBlending, OneFactor, Color, DepthTexture, FloatType, HalfFloatType, InstancedBufferGeometry,
  Matrix4, Mesh, MeshBasicNodeMaterial, NearestFilter, PlaneGeometry, QuadMesh, RedFormat, RGBAFormat, RGFormat,
  RenderTarget, Scene, StorageTexture, type Node, type Object3D, type PerspectiveCamera, type StorageBufferAttribute,
  Vector2, Vector3, Vector4, type WebGPURenderer,
} from 'three/webgpu'
import {
  cameraProjectionMatrix, cameraViewMatrix, float, Fn, globalId, If, instanceIndex, max, mix, output, positionGeometry, screenUV,
  smoothstep, storage, texture, textureSize, textureStore, uint, uniform, varying, vec2, vec3, vec4, wgslFn,
} from 'three/tsl'
import { ellipsoidCorner, ellipsoidHit, principalAxes } from './ellipsoid-render.js'
import type { ParticleEllipsoids } from './ellipsoids.js'
import { churn, corner, relax, sphere } from './surface.js'
import {bindLighting,environment,type WaterLightingOptions} from '../lighting.js'
import { type TankBox, validTriple } from './model.js'
import { runoff } from './runoff.js'
import { glazing, paneColumn, illuminate, reflected } from './optics.js'
import { createMicrobubbles } from './micro.js'

export interface ParticleRenderOptions {
  /** Shared optical controls. A shared sun takes precedence over setSun. */
  lighting?:WaterLightingOptions
  /** Nominal rest distance, in world metres. */
  spacing?:number
  /** Reconstruct the surface and optical path with borrowed volume-preserving
   * ellipsoids. Refresh the field after simulation and before rendering. */
  ellipsoids?:ParticleEllipsoids
  /** Optional borrowed float32 gas fraction per particle in [0,1]. */
  aeration?:StorageBufferAttribute
  /** Attach fine optical bubbles to particles with entrained air.
   * 'spray' resolves detached parcels as beads outside the liquid surface. */
  microbubbles?:boolean|'spray'
  /** March transmitted rays through the opaque depth buffer. Useful for
   * submerged solids. Adds up to 16 depth taps on covered pixels. */
  tracedRefraction?:boolean
  /** Borrow an opaque object for a separate refraction layer. Adds one
   * background draw without this object. Requires tracedRefraction. */
  submerged?:Object3D
  /** Transparent vertical walls in world metres. The optional time in
   * seconds drives rivulets and is read each frame. Enable runoff to
   * track the height of the draining film from wall contacts. */
  glass?:TankBox & {time?:number,runoff?:boolean}
  /** World direction toward the key light. Copied on creation. */
  sun?:Vector3
}

function makeFilterTexture(){
  const map=new StorageTexture()
  map.type=FloatType
  map.format=RedFormat
  map.minFilter=map.magFilter=NearestFilter
  return map
}
function fullscreen(pixel:Node<'vec4'>){
  const material=new MeshBasicNodeMaterial({depthTest:false,depthWrite:false})
  material.fragmentNode=pixel
  return new QuadMesh(material) as QuadMesh & {material:MeshBasicNodeMaterial}
}

/** Render a borrowed packed world-space position / relative density buffer.
 * Use a conventional perspective camera with the eye outside the liquid.
 * The opaque scene supplies color and solid depth. The result replaces
 * the full viewport and does not preserve depth for later geometry. */
export function createParticleRenderer(positions:StorageBufferAttribute,options:ParticleRenderOptions={}){
  const {spacing=.11,aeration,sun=new Vector3(-.7,.57,-.43)}=options
  if(positions.itemSize!==4||!(positions.array instanceof Float32Array)||
    !Number.isSafeInteger(positions.count)||positions.count<1||positions.count>2**23){
    throw RangeError('Expected 1 to 8388608 packed float32 vec4 particles')
  }
  if(aeration&&(aeration.itemSize!==1||aeration.count!==positions.count||
    !(aeration.array instanceof Float32Array)))throw RangeError('Expected one float32 air fraction per particle')
  if(!(spacing>=.0001&&spacing<=1000))throw RangeError('Invalid particle spacing')
  if(!Number.isFinite(sun.lengthSq())||sun.lengthSq()<1e-12)throw RangeError('Invalid sun direction')
  const {glass,submerged}=options
  if(submerged&&(!submerged.isObject3D||!options.tracedRefraction))
    throw RangeError('A submerged object requires traced refraction')
  if(glass&&(!validTriple(glass.min)||!validTriple(glass.max)||glass.min.some((a,i)=>a>=glass.max[i])))
    throw RangeError('Expected ordered glass bounds')
  const axes=options.ellipsoids?principalAxes(options.ellipsoids,positions.count):null
  const beads=options.microbubbles==='spray'
  const points=options.ellipsoids?.centers??positions
  const live=bindLighting(options.lighting),sky=environment(options.lighting)
  const light=uniform(sun.clone().normalize())
  const frustum=uniform(new Vector4()),clip=uniform(new Vector4())
  const viewToWorld=uniform(new Matrix4()),scale=uniform(1)
  const background=new RenderTarget(1,1,{type:HalfFloatType,depthTexture:new DepthTexture(1,1)})
  const front=new RenderTarget(1,1,{type:FloatType,format:RedFormat,
    minFilter:NearestFilter,magFilter:NearestFilter})
  const ping=makeFilterTexture(),pong=makeFilterTexture()
  const thickness=new RenderTarget(1,1,{depthBuffer:false,type:HalfFloatType,format:glass?RGBAFormat:aeration?RGFormat:RedFormat})
  const targets=[background,front,thickness]
  const plate=submerged?new RenderTarget(1,1,{type:HalfFloatType,depthTexture:new DepthTexture(1,1)}):null
  if(plate)targets.push(plate)
  const solid=texture(background.depthTexture!)
  const plane=new PlaneGeometry(2,2)
  const geometry=new InstancedBufferGeometry()
  geometry.setIndex(plane.index)
  geometry.setAttribute('position',plane.attributes.position)
  geometry.instanceCount=positions.count
  const particle=storage(points,'vec4').toReadOnly().element(instanceIndex)
  const centre=cameraViewMatrix.mul(vec4(particle.xyz,1))
  function splats(volume:boolean){
    const material=new MeshBasicNodeMaterial({depthWrite:!volume,depthTest:!volume,transparent:volume})
    if(volume){
      material.blending=CustomBlending
      material.blendSrc=OneFactor
      material.blendDst=OneFactor
    }
    // Isolated tips have no neighbors to replace the missing liquid.
    // Reduce their projected optical mass as well as their silhouette.
    // Retain enough support for the half-resolution integration grid.
    const dense=glass&&beads?smoothstep(.52,.84,particle.w):axes?smoothstep(.43,.82,particle.w):smoothstep(.51,.82,particle.w)
    // Stable variation for isolated spray only. Dense support and the
    // integration kernel stay independent of particle ordering.
    const drop=instanceIndex.mul(uint(2654435761)).shiftRight(24).toFloat().mul(.07/255).add(.04)
    const gas=aeration?storage(aeration,'float').toReadOnly().element(instanceIndex):null
    const size=volume?mix(.39,1.21,dense):mix(drop,.84,dense)
    // Airborne beads in the micro pass must not inherit the integrated
    // path through a disconnected pool behind them.
    const spray=beads&&gas?smoothstep(.16,.4,gas).mul((glass?smoothstep(.49,.68,particle.w):smoothstep(.38,.54,particle.w)).oneMinus()):null
    const fade=spray&&live?spray.mul(smoothstep(0,.2,live.foam)):spray
    const radius=(fade?size.mul(fade.oneMinus()):size).mul(spacing)
    const c=vec4(centre.xy,centre.z.negate(),radius)
    const bounds={c,q:positionGeometry.xy,projection:cameraProjectionMatrix,clip}
    const ray={c:varying(c),st:screenUV,frustum,clip,solid:volume&&plate?texture(plate.depthTexture!):solid}
    material.vertexNode=(axes?ellipsoidCorner({...bounds,...axes}):corner(bounds)) as Node<'vec4'>
    const hit=(axes?ellipsoidHit({...ray,u:varying(axes.u),v:varying(axes.v),w:varying(axes.w)}):
      sphere(ray)) as Node<'vec4'>
    if(volume){
      // Dense projected kernel 4s³/(πR²) (1-r²/R²)³ integrates to the
      // particle volume. Factor out one chord so opaque solids clip it.
      // Smooth support removes lattice bands from the path integral.
      const weight=2/(Math.PI*1.21**3)
      const path=hit.z.mul(weight).mul(hit.w.pow(5))
      const air=gas?varying(gas):float(0)
      const stretch=axes?varying(max(axes.u.w,max(axes.v.w,axes.w.w))):float(1)
      const visibility=churn({stretch,depthMap:texture(front.texture),st:screenUV,z:hit.x,air,spacing}) as Node<'vec3'>
      material.fragmentNode=vec4(visibility.mul(path),1)
    }else{
      material.depthNode=hit.y
      material.fragmentNode=vec4(hit.x,0,0,1)
    }
    const mesh=new Mesh(geometry,material)
    mesh.frustumCulled=false
    mesh.layers.enableAll()
    const scene=new Scene()
    scene.add(mesh)
    return {scene,material}
  }
  const nearest=splats(false),integral=splats(true)
  // The four alternating depth filters share one compute pass. Each dispatch reads
  // the preceding depth image and writes every pixel of the next one.
  const filter=relax(!!glass)
  const layer:Record<string,Node>=glass?{volume:texture(thickness.texture)}:{}
  const filters=(glass?[.69,1.31]:axes?[.74,1.64]:[.96,1.86]).flatMap((span,i)=>[0,1].map(vertical=>{
    const input=texture(vertical?ping:i===0?front.texture:pong)
    const output=vertical?pong:ping
    const axis=vertical?vec2(0,1):vec2(1,0)
    const pixel=globalId.xy
    return Fn(()=>{
      const size=textureSize(input)
      If(pixel.x.lessThan(size.x).and(pixel.y.lessThan(size.y)),()=>{
        const depth=filter({...layer,image:input,pixel,axis,spacing,span,scale}) as Node<'float'>
        textureStore(output,pixel,vec4(depth,0,0,1)).toWriteOnly()
      })
    })().computeKernel([8,8,1]).setName(`Relax particle depth ${i+1} ${vertical?'Y':'X'}`)
  }))
  const time=glass?uniform(0).onRenderUpdate(()=>glass.time??0):undefined
  const mist=options.microbubbles&&aeration?
    createMicrobubbles(points,aeration,spacing,pong,solid,clip,beads,time):null
  if(mist)targets.push(mist.target)
  const colorMap=texture(background.texture)
  const bounds:Record<string,Node>=glass?{lo:vec3(...glass.min),hi:vec3(...glass.max)}:{}
  const frame={...bounds,st:screenUV,surface:texture(pong),frustum,viewToWorld,spacing}
  const fluid=illuminate(!!mist,options.tracedRefraction,!!glass,!!plate)({
    ...(plate?{plate:texture(plate.texture),backDepth:texture(plate.depthTexture!)}:{}),
    ...(mist?{micro:texture(mist.target.texture)}:{}),
    ...frame,volume:texture(thickness.texture),
    colorMap,linearSampler:colorMap,solid,clip,sun:live?.sun??light,key:live?.key??vec3(1,.825,.57),
    skyLight:sky?sky(reflected(!!glass)(frame) as Node<'vec3'>):vec3(-1),
    deep:live?.scatter??live?.deep??vec3(.008,.154,.237),extinction:live?.absorption??vec3(1.52,.435,.267),
    amount:live?.foam??float(1),widthExtra:live?.roughness??float(0),
  }) as Node<'vec4'>
  const film=glass?.runoff?runoff(positions,glass,spacing):undefined
  const fronts=film?.sample(paneColumn(frame) as Node<'float'>)??vec2(1e6)
  const pixel=time?glazing({...frame,solid,clip,color:fluid,time,fronts}) as Node<'vec4'>:fluid
  const composite=fullscreen(pixel)
  // QuadMesh has its own camera. Give Three's fog factors the reconstructed
  // view Z and skip pixels where only the (already fogged) scene is visible.
  const depth=wgslFn(`fn fluidDepth(st:vec2f,surface:texture_2d<f32>,solid:texture_depth_2d,clip:vec4f)->f32{
    let z=textureLoad(surface,vec2i(st*vec2f(textureDimensions(surface))),0).x;
    let d=textureLoad(solid,vec2i(st*vec2f(textureDimensions(solid))),0);
    return select(0.,z,z<clip.w/(d+clip.z));
  }`)({...frame,solid,clip}) as Node<'float'>
  let previous:Scene['fog']|Node=null
  function syncFog(scene:Scene){
    const fog=scene.fogNode??scene.fog
    if(fog===previous)return
    previous=fog
    composite.material.fragmentNode=!fog?pixel:Fn(()=>{
      if('isNode' in fog){
        output.assign(pixel)
        const shaded=(fog as Node<'vec4'>).context({getViewZ:()=>depth.negate()})
        return depth.greaterThan(0).select(shaded,pixel)
      }
      const factor='density' in fog
        ?depth.mul(uniform(fog.density).onRenderUpdate(()=>fog.density)).pow(2).negate().exp().oneMinus()
        :depth.smoothstep(uniform(fog.near).onRenderUpdate(()=>fog.near),uniform(fog.far).onRenderUpdate(()=>fog.far))
      return vec4(mix(pixel.rgb,uniform(fog.color).rgb,depth.greaterThan(0).select(factor,0)),pixel.a)
    })()
    composite.material.needsUpdate=true
  }
  const size=new Vector2(),clear=new Color()
  let disposed=false
  return {
    setSun(direction:Vector3){
      if(disposed)throw Error('Particle renderer disposed')
      if(!Number.isFinite(direction.lengthSq())||direction.lengthSq()<1e-12)throw RangeError('Invalid sun direction')
      light.value.copy(direction).normalize()
    },
    render(renderer:WebGPURenderer,scene:Scene,camera:PerspectiveCamera){
      if(disposed)throw Error('Particle renderer disposed')
      if(!renderer.hasInitialized())throw Error('Initialize the renderer before drawing particles')
      if(!camera.isPerspectiveCamera||renderer.reversedDepthBuffer||renderer.logarithmicDepthBuffer)
        throw RangeError('Expected perspective camera with standard depth')
      const target=renderer.getRenderTarget()
      if(target)size.set(target.width,target.height)
      else renderer.getDrawingBufferSize(size)
      if(!Number.isSafeInteger(size.x)||!Number.isSafeInteger(size.y)||size.x<0||size.y<0)
        throw RangeError('Invalid drawing buffer dimensions')
      if(!size.x||!size.y)return
      // Bound transient allocation on HiDPI displays and oversized targets.
      const ratio=Math.min(1,4096/Math.max(size.x,size.y),Math.sqrt(4194304/(size.x*size.y)))
      const w=Math.max(1,Math.floor(size.x*ratio)),h=Math.max(1,Math.floor(size.y*ratio))
      if(camera.coordinateSystem!==renderer.coordinateSystem){
        camera.coordinateSystem=renderer.coordinateSystem
        camera.updateProjectionMatrix()
      }
      camera.updateWorldMatrix(true,false)
      const m=camera.projectionMatrix.elements
      if(!(camera.near>0&&camera.far>camera.near&&Number.isFinite(camera.far)&&
           m.every(Number.isFinite)&&m[0]>1e-6&&m[5]>1e-6&&m[14]<0&&m[10]<-1&&m[11]===-1&&
           camera.matrixWorld.elements.every(Number.isFinite)&&Math.abs(camera.matrixWorld.determinant())>1e-8))
        throw RangeError('Invalid particle camera projection')
      frustum.value.set(2/m[0],-2/m[5],(m[8]-1)/m[0],(m[9]+1)/m[5])
      clip.value.set(camera.near,camera.far,m[10],m[14])
      scale.value=h*m[5]*.5
      viewToWorld.value.copy(camera.matrixWorld)
      // Only the broad projected density kernel tolerates a coarser grid.
      // Keep the silhouette, obstacle depth and normal reconstruction sharp.
      for(const rt of targets){
        if(rt===thickness)rt.setSize(Math.ceil(w/2),Math.ceil(h/2))
        else rt.setSize(w,h)
      }
      ping.setSize(w,h,1)
      pong.setSize(w,h,1)
      const face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
      const autoColor=renderer.autoClearColor,autoDepth=renderer.autoClearDepth,depth=renderer.getClearDepth()
      const auto=renderer.autoClear,alpha=renderer.getClearAlpha(),mrt=renderer.getMRT()
      renderer.getClearColor(clear)
      try{
        renderer.setMRT(null)
        renderer.autoClear=renderer.autoClearColor=renderer.autoClearDepth=true
        renderer.setClearDepth(1)
        film?.update(renderer,glass?.time??0)
        if(plate&&submerged){
          renderer.setRenderTarget(plate)
          const visible=submerged.visible
          submerged.visible=false
          try{renderer.render(scene,camera)}finally{submerged.visible=visible}
        }
        renderer.setRenderTarget(background)
        renderer.render(scene,camera)
        renderer.setClearColor(0,0)
        renderer.setRenderTarget(front)
        renderer.render(nearest.scene,camera)
        renderer.setRenderTarget(thickness)
        renderer.render(integral.scene,camera)
        renderer.compute(filters,[Math.ceil(w/8),Math.ceil(h/8),1])
        if(mist){
          renderer.setRenderTarget(mist.target)
          renderer.render(mist.scene,camera)
        }
        renderer.setRenderTarget(target,face,level)
        syncFog(scene)
        composite.render(renderer)
      }finally{
        renderer.setRenderTarget(target,face,level)
        renderer.setMRT(mrt)
        renderer.setClearColor(clear,alpha)
        renderer.autoClear=auto
        renderer.autoClearColor=autoColor
        renderer.autoClearDepth=autoDepth
        renderer.setClearDepth(depth)
      }
    },
    dispose(){
      if(disposed)return
      disposed=true
      geometry.dispose()
      nearest.material.dispose()
      integral.material.dispose()
      for(const pass of filters)pass.dispose()
      ping.dispose();pong.dispose()
      film?.dispose()
      mist?.dispose()
      composite.material.dispose()
      for(const rt of targets)rt.dispose()
    },
  }
}
