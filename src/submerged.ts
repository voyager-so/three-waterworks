import { Matrix4, RenderPipeline, Vector3, type Node, type PerspectiveCamera, type Scene, type WebGPURenderer } from 'three/webgpu'
import { cameraPosition, cameraProjectionMatrix, cameraViewMatrix, pass, positionWorld, reflector, texture, uniform, uv, vec3, vec4, wgsl, wgslFn } from 'three/tsl'
import { reefIrradianceWGSL, reefPivot, reefSpan, type createCaustics } from './caustics.js'
import { createDiveStencil, cutWGSL, type DiveField } from './dive-stencil.js'
import { lensClock, lensWGSL } from './wet-lens.js'
import {bindLighting,type WaterLightingOptions} from './lighting.js'
import { SUN } from './waves.js'
import { opticsWGSL } from './optics.js'


/** Project a point on the reflected underwater ray into Three's oblique
 * mirror camera. The reflected camera reverses X and the UV origin reverses
 * Y. Mirroring the target instead lets us use the original view matrix.
 * Last two lanes recover the distance from a sampled WebGPU oblique depth.
 * The clip plane in the reflected view is -worldY, scaled at the opposite
 * far corner. For unit ray r, depth = (eye.y + d*r.y)/(d*scale). */
const mirrorRay=wgslFn(`fn reefMirrorRay(
  p:vec3f,eye:vec3f,n:vec3f,v:mat4x4f,proj:mat4x4f
)->vec4f{
  let internal=reflect(normalize(p-eye),n);
  // Approximate parallax with a plane six metres below the waves.
  let point=p+internal*(6./max(.26,-internal.y));
  let r=normalize(point*vec3f(1.,-1.,1.)-eye);
  let clip=proj*v*vec4f(r,0.);
  let st=.5-.5*clip.xy/max(.001,clip.w);
  let up=v[1].xyz;
  let corner=(sign(up.xy)+proj[2].xy)/vec2f(proj[0].x,proj[1].y);
  let invFar=(1.+proj[2].z)/proj[3].z;
  let scale=dot(corner,up.xy)-up.z+eye.y*invFar;
  return vec4f(st,scale*clip.w,r.y);
}`)

const captured=`
    let border=min(coords.x,min(coords.y,min(1.-coords.x,1.-coords.y)));
    let denominator=coords.w-depth*coords.z;
    let travel=-eye.y/max(1e-5,denominator)-distance(p,eye);
    let confidence=smoothstep(.003,.077,border)*smoothstep(.06,.61,-eye.y)
      *smoothstep(.02,.29,-internal.y)*smoothstep(.0,.29,travel)
      *(1.-smoothstep(20.,36.,travel))*select(0.,1.,depth>0.&&depth<1.&&denominator>0.&&coords.z>0.);
    // The dive composite accounts for the eye-to-surface segment. Only
    // the reflected segment travels through water here.
    let beer=exp(-extinction*max(0.,travel));
    let haze=deep*(.62+.39*internal.y);
    reef=mix(reef,sceneColor*beer+haze*(1.-beer),confidence);
`

/** Water to air, with an optional reflected scene below the mean plane. */
export function underside(optics:ReturnType<typeof wgsl>,field:Node<'vec4'>,time:Node<'float'>,
    amount:Node<'float'>,reflections:boolean,resolutionScale:number,sun:{sunDir:Node,sunTint:Node},
    sample?: (ray:Node<'vec3'>)=>Node<'vec3'>,lighting?:WaterLightingOptions){
  const live=bindLighting(lighting)
  const normal=wgslFn(`fn reefUnderNormal(p:vec3f,field:vec4f,t:f32)->vec3f{
    let flow=p.xz-vec2f(.68,.49)*t;
    let ripples=waterNoiseGrad(flow*2.8).yz+.64*waterNoiseGrad(7.7*flow.yx+.78*t).yz;
    let slopes=field.yz+.048*ripples;
    return normalize(vec3f(slopes.x,-1.,slopes.y));
  }`,[optics])
  const shade=wgslFn(`fn underside(
    p:vec3f,eye:vec3f,field:vec4f,t:f32,amount:f32,n:vec3f,
    deep:vec3f,extinction:vec3f,body:vec3f,${sample?'through:vec3f':'sunDir:vec3f,sunTint:vec3f'}
    ${reflections?',coords:vec4f,sceneColor:vec3f,depth:f32':''}
  )->vec3f{
    let incident=normalize(p-eye);
    let cosine=saturate(-dot(n,incident));
    let ratio=1.333;
    let sine2=ratio*ratio*(1.-cosine*cosine);
    let outCos=sqrt(max(0.,1.-sine2));
    ${sample?'':`let outgoing=normalize(ratio*incident+(ratio*cosine-outCos)*n);
    let through=skyColorAt(outgoing,t,sunDir,sunTint);`}
    let rs=(ratio*cosine-outCos)/max(.001,ratio*cosine+outCos);
    let rp=(cosine-ratio*outCos)/max(.001,cosine+ratio*outCos);
    let fresnel=saturate(.5*(rs*rs+rp*rp));
    let internal=reflect(incident,n);
    let path=6./max(.23,-internal.y);
    let point=p.xz+internal.xz*path;
    let light=.13+.63*waterNoise(point*.78)+.24*waterNoise(point*3.7);
    var reef=mix(body,vec3f(.23,.64,.47)*light,exp(-.08*path));
    ${reflections?captured:''}
    let color=mix(through,reef,max(fresnel,smoothstep(.994,1.,sine2)));
    return mix(color,vec3f(.39,.72,.73),saturate(field.w*amount));
  }`,[optics])
  const p=positionWorld,eye=cameraPosition,t=time
  const n=normal({p,field,t}) as Node<'vec3'>
  // Snell's window closes at the critical angle. Keep a valid ray even
  // where the Fresnel term subsequently masks total internal reflection.
  const outgoing=wgslFn(`fn airRay(p:vec3f,eye:vec3f,n:vec3f)->vec3f{
    let ray=refract(normalize(p-eye),n,1.333);
    return select(-n,ray,dot(ray,ray)>.5);
  }`)
  const args={p,eye,field,t,amount,n,deep:live?.deep??vec3(.006,.143,.233),
    body:live?.deep??vec3(.013,.185,.225),extinction:live?.absorption??vec3(.181,.083,.062),
    ...(sample?{through:sample(outgoing({p,eye,n}) as Node<'vec3'>)}:sun)}
  if(!reflections)return {color:shade(args) as Node<'vec3'>,mirror:null}
  const mirror=reflector({resolutionScale,bounces:false,depth:true})
  // Two independent reflectors share Three's placeholder texture while
  // compiling. Prevent the node builder from merging their bindings.
  mirror.mergeable=false
  mirror.target.rotation.x=Math.PI/2
  const coords=mirrorRay({p,eye,n,v:cameraViewMatrix,proj:cameraProjectionMatrix}) as Node<'vec4'>
  const depth=mirror.getDepthNode()
  mirror.uvNode=depth.uvNode=coords.xy
  const color=shade({...args,coords,sceneColor:mirror.rgb,depth:depth.r}) as Node<'vec3'>
  return {color,mirror}
}

const aperture=`
  var beam=0.;
  // Project a drifting aperture field along the refracted sun direction.
  // Scattering uses the actual visible water column up to the depth buffer.
  for(var i=0;i<12;i++){
    let d=limit*(f32(i)+.5)/12.;
    let point=eye+ray*d;
    let entry=point.xz-light.xz*(point.y/light.y);
    let a=waterNoise(entry*.51-t*vec2f(.12,.17));
    let b=waterNoise(entry*1.36+vec2f(.15,-.07)*t);
    let focus=smoothstep(.46,.83,a*.71+b*.29);
    beam+=focus*exp(-.14*d+.058*min(0.,point.y));
  }
  let sunbeams=beam*(limit/12.)*(.022+.21*pow(along,6.))*scatter*key;
`

// Integrate direct scattering with equal optical mass per interval. The
// sheared path is constant along a flat-water light ray. Its screen-space
// projection is not needed, so this works inside a non-uniform wet branch.
const shafts=`
  let down=light.xz/(-light.y);
  let startUV=.5+(eye.xz+down*(eye.y+${reefPivot}))/${reefSpan}.;
  let drift=(ray.xz+down*ray.y)/${reefSpan}.;
  let footprint=length(drift)*f32(textureDimensions(fluxMap,0).x);
  let mass=(1.-exp(-.14*limit))/16.;
  var beam=0.;
  for(var i=0;i<16;i++){
    let transmittance=1.-(f32(i)+.5)*mass;
    let d=-log(transmittance)/.14;
    let point=eye+ray*d;
    // The support of a sample grows down the path and collapses looking
    // into the sun, keeping aligned folds sharp and filtering across them.
    let spanPixels=footprint*mass/(.14*transmittance);
    let lod=log2(max(1.,.26*spanPixels));
    let layers=textureSampleLevel(fluxMap,smp,startUV+d*drift,lod);
    let irradiance=reefIrradiance(point,layers);
    // Broad diffuse scattering already supplies most of the background.
    let focus=max(0.,irradiance-.72);
    beam+=focus*exp(.058*min(0.,point.y));
  }
  let sunbeams=beam*(mass/.14)*(.022+.21*pow(along,6.))*scatter*key;
`

function volume(projected:boolean,cut:boolean,lens:boolean){
  return wgslFn(`fn diveVolume(
  st:vec2f,rgb:vec3f,depth:f32,world:mat4x4f,eye:vec3f,level:vec3f,sun:vec3f,key:vec3f,deep:vec3f,extinction:vec3f,scatter:vec3f,
  ${lens?'age:f32,image:texture_2d<f32>,lensSampler:sampler,':''}
  ${cut?'origin:vec2f,heights:mat4x4f,':''}
  ${projected?'fluxMap:texture_2d<f32>,smp:sampler':'t:f32'}
)->vec3f{
  let ndc=vec2f(st.x,1.-st.y)*2.-1.;
  let farPoint=world*vec4f(ndc,depth,1.);
  let delta=farPoint.xyz/max(1.e-6,farPoint.w)-eye;
  let distance=min(60.,length(delta));
  let ray=normalize(delta);
  // Classify the near-plane sample against the local tangent. During
  // submersion different pixels can fall on either side of the meniscus.
  let clipPoint=world*vec4f(ndc,0.,1.);
  let stepToNear=clipPoint.xyz/clipPoint.w-eye;
  let plane=level.x+dot(level.yz,stepToNear.xz);
  let interfaceY=${cut?'diveCut(eye.xz+stepToNear.xz,origin,heights,plane)':'plane'};
  let gap=interfaceY-eye.y-stepToNear.y;
  let wet=smoothstep(-.002,.002,gap);
  if(wet==0.){return ${lens?'lensColor(st,rgb,age,image,lensSampler)':'rgb'};}
  let light=refract(-sun,vec3f(0.,1.,0.),1./1.333);
  let along=saturate(dot(ray,-light));
  let fog=deep*(.62+.39*ray.y+.48*along);
  let beer=exp(-extinction*distance)*(1.-smoothstep(32.,55.,distance));
  let limit=min(28.,distance);
  ${projected?shafts:aperture}
  let color=rgb*beer*vec3f(1.24,1.05,1.)+fog*(1.-beer)+sunbeams;
  let rim=1.-smoothstep(.001,.005,abs(gap));
  return mix(rgb,color,wet)*(1.-.26*rim);
}`,[wgsl(projected?reefIrradianceWGSL:opticsWGSL('reef')),...(cut?[cutWGSL]:[]),...(lens?[lensWGSL]:[])])
}

export interface DivePassOptions {
  caustics?:Pick<ReturnType<typeof createCaustics>,'irradianceMap'>
  field?:DiveField
  elevation?:(x:number,z:number)=>number
  wetLens?:boolean
  lighting?:WaterLightingOptions
}

/** Composite in linear light using the depth at each pixel. With a reef
 * projector, integrate sunlight from its four depths. The caller retains
 * ownership of the inputs. */
export function createDivePass({caustics,field,elevation=()=>0,wetLens=false,lighting}:DivePassOptions={}){
  const live=bindLighting(lighting)
  const stencil=field&&createDiveStencil(field)
  const world=uniform(new Matrix4()),eye=uniform(new Vector3()),level=uniform(new Vector3())
  const t=uniform(0)
  const map=caustics && texture(caustics.irradianceMap)
  const clock=wetLens?lensClock():null
  const age=uniform(-1)
  function createPipeline(renderer:WebGPURenderer,scene:Scene,camera:PerspectiveCamera){
    const scenePass=pass(scene,camera)
    const image=scenePass.getTextureNode()
    const pixel=volume(!!map,!!stencil,!!clock)({...stencil?.args,st:uv(),rgb:image.rgb,
      ...(clock?{age,image,lensSampler:image}:{}),
      sun:live?.sun??vec3(...SUN.reef).normalize(),key:live?.key??vec3(1),
      deep:live?.deep??vec3(.006,.143,.233),extinction:live?.absorption??vec3(.181,.083,.062),
      scatter:live?.scatter??vec3(.58,1,.84),
      depth:scenePass.getTextureNode('depth').r,world,eye,level,...(map?{fluxMap:map,smp:map}:{t})}) as Node<'vec3'>
    return {renderer,scenePass,pipeline:new RenderPipeline(renderer,vec4(pixel,1))}
  }
  let view:ReturnType<typeof createPipeline>|undefined
  let disposed=false
  return {
    get time(){return t.value},
    /** Supply a world-space eye position when tracking an intermediate pose. */
    update(_renderer:WebGPURenderer,seconds:number,{position}:{position?:{x:number;y:number;z:number}}={}){
      if(disposed)throw Error('Dive pass disposed')
      if(!Number.isFinite(seconds))throw RangeError('Invalid dive time')
      if(clock&&position)age.value=clock.track(seconds,position.y-elevation(position.x,position.z))
      t.value=seconds
    },
    /** Clear retained water on a camera cut. */
    resetLens(){
      if(disposed)throw Error('Dive pass disposed')
      clock?.reset()
      age.value=-1
    },
    render(renderer:WebGPURenderer,scene:Scene,camera:PerspectiveCamera){
      if(disposed)throw Error('Dive pass disposed')
      view??=createPipeline(renderer,scene,camera)
      if(view.renderer!==renderer)throw Error('Dive pass belongs to another renderer')
      view.scenePass.scene=scene
      view.scenePass.camera=camera
      // Match Three's WebGPU projection before the very first render.
      if(camera.coordinateSystem!==renderer.coordinateSystem){
        camera.coordinateSystem=renderer.coordinateSystem
        camera.updateProjectionMatrix()
      }
      camera.updateWorldMatrix(true,false)
      eye.value.setFromMatrixPosition(camera.matrixWorld)
      const {x,z}=eye.value
      stencil?.update(x,z,elevation)
      const e=.06
      level.value.set(elevation(x,z),(elevation(x+e,z)-elevation(x-e,z))/(2*e),
        (elevation(x,z+e)-elevation(x,z-e))/(2*e))
      world.value.multiplyMatrices(camera.matrixWorld,camera.projectionMatrixInverse)
      if(clock)age.value=clock.track(t.value,eye.value.y-level.value.x)
      view.pipeline.render()
    },
    dispose(){
      if(disposed)return
      disposed=true
      view?.pipeline.dispose()
      view?.scenePass.dispose()
    },
  }
}
