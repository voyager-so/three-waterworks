import { Matrix4, RenderPipeline, Vector3, type Node, type Vector4, type PerspectiveCamera, type Scene, type WebGPURenderer } from 'three/webgpu'
import { cameraPosition, cameraProjectionMatrix, cameraViewMatrix, pass, positionWorld, reflector, texture, textureSize, uniform, uv, vec2, vec3, vec4, wgsl, wgslFn } from 'three/tsl'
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

// Diffuse downwelling attenuation for clear ocean water at the reef's
// 50 degree solar zenith (Lee et al. 2005, doi:10.1029/2004JC002573).
const downwelling='vec3f(.296,.0922,.0648)'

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
    let haze=deep*exp(${downwelling}*min(0.,internal.y*max(0.,travel)*.5));
    let reflectedLight=exp(${downwelling}*min(0.,internal.y*max(0.,travel)));
    reef=mix(reef,sceneColor*reflectedLight*beer+haze*(1.-beer),confidence);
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
    let beerBack=exp(-extinction*path);
    var reef=mix(deep,body*exp(-6.*${downwelling}),beerBack);
    ${reflections?captured:''}
    // Reduced radiance L/n² is invariant across refraction before the Fresnel loss.
    let color=mix(through*ratio*ratio,reef,max(fresnel,smoothstep(.994,1.,sine2)));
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
const shafts=(shadow:boolean,calibrated:boolean,focused:boolean)=>`
  let down=light.xz/(-light.y);
  let startUV=.5+(eye.xz+down*(eye.y+${reefPivot}))/${reefSpan}.;
  let drift=(ray.xz+down*ray.y)/${reefSpan}.;
  let footprint=length(drift)*f32(textureDimensions(fluxMap,0).x);
  let steps=${focused?32:16};
  let mass=(1.-exp(-.14*limit))/f32(steps);
  ${focused?`// Stagger the quadrature inside each interval across neighbouring
  // pixels. A fixed phase avoids coherent stripes and temporal shimmer.
  let tile=fract(dot(floor(pixel*.5),vec2f(.381966,.173205)));
  let phase=fract(311.7*tile*(tile+.87)+dot(pixel,vec2f(.5,.25)));`:''}
  var beam=${calibrated?'vec3f(0.)':'0.'};
  for(var i=0;i<steps;i++){
    let transmittance=1.-(f32(i)+${focused?'.12+.76*fract(phase+.618034*f32(i))':'.5'})*mass;
    let d=-log(transmittance)/.14;
    let point=eye+ray*d;
    // The support of a sample grows down the path and collapses looking
    // into the sun, keeping aligned folds sharp and filtering across them.
    let spanPixels=footprint*mass/(.14*transmittance);
    let lod=log2(max(1.,${focused?'.42':'.26'}*spanPixels));
    let layers=textureSampleLevel(fluxMap,smp,startUV+d*drift,lod);
    let irradiance=reefIrradiance(point,layers);
    // Broad diffuse scattering already supplies most of the background.
    ${focused?`// A fold persists through neighbouring depth planes. Use its
    // peak for the narrow, forward-scattered lobe. The broad lobe
    // remains in the analytic integral below.
    let peak=max(layers.y,max(layers.z,layers.w));
    let excess=max(0.,mix(irradiance,min(peak,5.),.62)-1.18);
    let focus=excess*excess/(.36+excess);`:'let focus=max(0.,irradiance-.72);'}
    ${shadow?`let relative=point.xz+down*point.y-blocker.xy;
    let r=length(relative-blocker.zw*clamp(dot(relative,blocker.zw)/max(.0001,dot(blocker.zw,blocker.zw)),-1.,1.));
    let shade=smoothstep(.54,1.23-.11*min(0.,point.y),r);`:'let shade=1.;'}
    ${calibrated?`// Divide out the scalar importance distribution before
    // applying wavelength-dependent loss on both legs of the path.
    let loss=${downwelling}*min(0.,point.y)-d*(extinction-.14);
    beam+=shade*focus*exp(loss);`:'beam+=shade*focus*exp(.058*min(0.,point.y));'}
  }
  let sunbeams=beam*(mass/.14)*${focused?'(.021+.048*pow(1.09-along,-.91))':'(.022+.21*pow(along,6.))'}*scatter*key;
`

// Signed clearance in lens space. Bend both colour and depth together
// before reconstructing the water column, preserving hull silhouettes.
function interfaceRay(cut:boolean,meniscus:boolean,dome:boolean){
  return wgslFn(`fn interfaceRay(st:vec2f,world:mat4x4f,eye:vec3f,level:vec3f,t:f32${dome?',textureSizePx:vec2f':''}
    ${cut?',origin:vec2f,heights:mat4x4f':''})->vec3f{
  let ndc=vec2f(st.x,1.-st.y)*2.-1.;
  // Classify the near-plane sample against the local tangent. During
  // submersion different pixels can fall on either side of the meniscus.
  let clipPoint=world*vec4f(ndc,0.,1.);
  let stepToNear=clipPoint.xyz/clipPoint.w-eye;
  let plane=level.x+dot(level.yz,stepToNear.xz);
  let interfaceY=${cut?'diveCut(eye.xz+stepToNear.xz,origin,heights,plane)':'plane'};
  let gap=interfaceY-eye.y-stepToNear.y;
  ${meniscus?`let gradient=vec2f(dpdx(gap),dpdy(gap));
  let normal=gradient/max(1.e-7,length(gradient));
  // A millimetre of water on the port is about 15 pixels at
  // 1080p, a 50 mm near plane and a 70 degree vertical field.
  let lane=st.x*23.+sin(st.x*12.+1.3*t)+1.64*t;
  let swell=sin(8.7*st.x-1.8*t)+.52*sin(lane);
  let ripple=sin(lane*2.36-5.1*t)+.44*cos(103.*st.x+3.6*t);
  ${dome?`// Project the contact line around a circular port. A travelling
  // crest climbs one side while the opposite rim drains. Sample
  // back toward the true interface so both depth and colour bend.
  let side=2.*st.x-1.;
  let climb=.0032*side*side+.0019*sin(st.x*6.6+t*1.29)+.0014*swell+.00029*ripple;
  let gapPort=gap+climb;
  let width=max(.00162,2.*length(gradient))*(1.+.19*swell+.11*ripple);
  let q=gapPort/width;
  let portBend=climb*gradient/max(1.e-12,dot(gradient,gradient));
  let pull=portBend/textureSizePx*exp(-.013*q*q);`:
  `let width=max(.00101,2.*length(gradient))*(1.+.17*swell+.09*ripple);
  let q=(gap+.00063*swell+.00016*ripple)/width;
  let pull=vec2f(0.);`}
  // Steep wet rays clear the grazing underside of the nearest
  // wave. Return smoothly to the dome projection below the lip.
  let bend=.052*q*exp(-.94*q*q)+.024*smoothstep(0.,1.,q)*exp(-.067*q*q);
  let wet=smoothstep(.0,2.,q)*(1.-smoothstep(.04,.52,abs(eye.y-level.x)));
  // A nearly centred dome port retains a small fraction of the
  // flat-port angular compression. Bound the warp to the captured frame.
  let center=world*vec4f(0.,0.,0.,1.);
  let axis=normalize(center.xyz/center.w-eye);
  let cosine=dot(normalize(stepToNear),axis);
  let cos2=cosine*cosine;
  let scale=sqrt(cos2/(1.333*1.333-1.+cos2));
  let offset=pull+bend*(normal+vec2f(.13*ripple,0.))-.18*(1.-scale)*(st-.5)*wet*smoothstep(.0008,.005,gap);
  let room=select(st,1.-st,offset>vec2f(0.));
  return vec3f(st+offset*smoothstep(vec2f(0.),abs(offset)*1.5+.001,room),q);`
    :'return vec3f(st,gap);'}
}`,cut?[cutWGSL]:[])
}

// The out-of-focus port spreads radiance along and across the
// interface. Leave the depth on the central refracted ray.
const defocus=wgslFn(`fn defocus(st:vec2f,port:vec2f,gap:f32,t:f32,c:vec3f,image:texture_2d<f32>,smp:sampler)->vec3f{
  let weight=1.-smoothstep(.13,2.28,abs(gap));
  if(weight<=0.){return c;}
  let size=vec2f(textureDimensions(image));
  let d=vec2f(size.y/size.x,1.)*(.001+.0045*weight);
  var blur=c;
  for(var i=0;i<4;i++){
    let angle=f32(i)*2.4;
    let offset=d*vec2f(cos(angle),sin(angle))*sqrt(f32(i)+1.);
    blur+=textureSampleLevel(image,smp,st+offset,0.).rgb+textureSampleLevel(image,smp,st-offset,0.).rgb;
  }
  // A grazing ray sees the inverted scene above the lip. Capillary
  // slopes break that reflection into streaks along the tangent.
  let lane=port.x*64.+2.*sin(port.x*17.-t);
  let slope=sin(lane+2.43*t)+.44*sin(3.16*lane-4.1*t)+.23*sin(7.23*lane+t);
  let film=gap+.086*slope;
  let fold=smoothstep(-1.76,-.52,film)*(1.-smoothstep(.2,.61,film));
  let near=sin(9.*film+1.7*slope+.75*t);
  let far=sin(19.*film+sin(96.*port.x+t)+slope);
  let source=port+vec2f(.0016*slope,-.09-.035*near-.011*far-.039*film);
  let spread=vec2f(.0017,.004);
  let reflected=(textureSampleLevel(image,smp,source,0.).rgb+
    textureSampleLevel(image,smp,source-spread,0.).rgb+
    textureSampleLevel(image,smp,source+spread,0.).rgb)/3.;
  // A crest can catch open sky between two slopes reflecting the hull.
  let sky=textureSampleLevel(image,smp,vec2f(source.x,max(0.,port.y-.37)),0.).rgb;
  let facet=mix(reflected,sky,.17+.22*smoothstep(.67,1.2,near+.29*far));
  return mix(mix(c,blur/9.,weight),facet,.86*fold);
}`)

function volume(projected:boolean,meniscus:boolean,dome:boolean,lens:boolean,depthLighting:boolean,shadow:boolean,focused:boolean){
  return wgslFn(`fn diveVolume(
  st:vec2f,rgb:vec3f,depth:f32,world:mat4x4f,eye:vec3f,gap:f32,sun:vec3f,key:vec3f,deep:vec3f,extinction:vec3f,scatter:vec3f,
  ${shadow?'blocker:vec4f,':''}
  ${focused?'pixel:vec2f,':''}
  ${dome&&lens?'clock:f32,':''}
  ${lens?'age:f32,image:texture_2d<f32>,lensSampler:sampler,':''}
  ${projected?'fluxMap:texture_2d<f32>,smp:sampler':'t:f32'}
)->vec3f{
  let ndc=vec2f(st.x,1.-st.y)*2.-1.;
  let farPoint=world*vec4f(ndc,depth,1.);
  let delta=farPoint.xyz/max(1.e-6,farPoint.w)-eye;
  let distance=min(60.,length(delta));
  let ray=normalize(delta);
  ${meniscus?'let wet=smoothstep(-.84,.7,gap);':'let wet=smoothstep(-.002,.002,gap);'}
  if(wet==0.){
    ${dome&&lens?`// Spray keeps a few beads pinned above a held waterline.
    // Use the draining film instead on emergence.
    if(age<0.&&gap> -47.){
      let beadAge=1.34+.136*sin(.71*clock)+.042*sin(.47*clock);
      let beads=lensColor(st,rgb,beadAge,image,lensSampler);
      let pin=smoothstep(2.,5.,-gap)*(1.-smoothstep(14.,37.,-gap));
      return mix(rgb,beads,.79*pin);
    }`:''}
    return ${lens?(meniscus?
      'mix(rgb,lensColor(st,rgb,age,image,lensSampler),smoothstep(.0,.11,age)*smoothstep(2.,5.,-gap))'
      :'lensColor(st,rgb,age,image,lensSampler)'):'rgb'};
  }
  let light=refract(-sun,vec3f(0.,1.,0.),1./1.333);
  let along=saturate(dot(ray,-light));
  ${depthLighting?`// Integrate c L_inf exp(-c s) exp(-Kd z(s)) along the ray.
  // Interpolate optical depth between the two submerged endpoints.
  ${focused?`// Once direct visibility has gone, integrate the same far
  // column on both sides of distant geometry silhouettes.
  let path=mix(distance,40.,smoothstep(12.,24.,distance));`:'let path=distance;'}
  let receiver=min(0.,eye.y+ray.y*path);
  let eyeLight=exp(${downwelling}*min(0.,eye.y));
  let diffuse=exp(${downwelling}*receiver);
  let optical=extinction*path;
  let beer=exp(-optical);
  let rate=optical-${downwelling}*(receiver-min(0.,eye.y));
  let nearZero=abs(rate)<vec3f(.001);
  let integral=(eyeLight-diffuse*beer)/select(rate,vec3f(1.),nearZero);
  // First angular moment of the downwelling field. Upward views
  // receive more forward scatter than rays into the seabed.
  let fog=deep*(.72+.66*ray.y+.52*along)*optical*select(integral,eyeLight*(1.-.5*rate),nearZero);
  `:`let fog=deep*(.62+.39*ray.y+.48*along);
  let beer=exp(-extinction*distance)*(1.-smoothstep(32.,55.,distance));`}
  let limit=min(28.,distance);
  ${projected?shafts(shadow,depthLighting,focused):aperture}
  ${depthLighting?`// Meter the camera at the eye, never separately across the split.
  // Compensate for green irradiance loss over the first five metres
  // and open approximately one stop once the whole lens is wet.
  let adaptation=exp(${downwelling}.y*clamp(-eye.y,0.,5.));
  ${focused?`// Particles scatter the direct image out of the viewing cone
  // on long oblique paths, leaving only the water column.
  let direct=rgb*diffuse*beer*(1.-smoothstep(12.,27.,distance));
  let balance=mix(vec3f(2.24,1.23,1.),vec3f(1.),smoothstep(3.,12.,distance));
  let submerged=adaptation*mix(1.54,1.77,smoothstep(.12,3.,-eye.y));
  let color=(direct*balance+fog+sunbeams)*submerged;`:
    'let color=(rgb*diffuse*beer+fog+sunbeams)*adaptation*mix(1.,2.05,smoothstep(.12,3.,-eye.y));'}`
    :'let color=rgb*beer*vec3f(1.24,1.05,1.)+fog*(1.-beer)+sunbeams;'}
  ${meniscus?`// Sky reflected from the upper curve, then the darker
  // internally reflecting fold. Keep the scene visible across both.
  let fold=exp(-9.*(gap-.36)*(gap-.36));
  let lip=exp(-7.*(gap+.46)*(gap+.46));
  let glimmer=exp(-18.*(gap-.91)*(gap-.91));
  let reflection=vec3f(.42,.64,.83)*(.094*lip+.032*glimmer);
  return mix(rgb,color,wet)*(1.-.43*fold)+reflection;`:
  `let rim=1.-smoothstep(.001,.005,abs(gap));
  return mix(rgb,color,wet)*(1.-.26*rim);`}
}`,[wgsl(projected?reefIrradianceWGSL:opticsWGSL('reef')),...(lens?[lensWGSL]:[])])
}

export interface DivePassOptions {
  caustics?:Pick<ReturnType<typeof createCaustics>,'irradianceMap'>
  field?:DiveField
  elevation?:(x:number,z:number)=>number
  /** Attenuate downwelling light by receiver depth as well as viewing distance. */
  depthLighting?:boolean
  /** Refract across a curved meniscus at the near-plane waterline. */
  meniscus?:boolean|'dome'
  /** Optional surface shadow for projected shafts. XZ centre followed by
   * the XZ half-axis of a capsule with a one-metre radius. */
  shaftBlocker?:Vector4
  /** Resolve narrow forward-scattered beams from the caustic projector. */
  focusedShafts?:boolean
  wetLens?:boolean
  lighting?:WaterLightingOptions
}

/** Composite in linear light using the depth at each pixel. With a reef
 * projector, integrate sunlight from its four depths. The caller retains
 * ownership of the inputs. */
export function createDivePass({caustics,field,elevation=()=>0,wetLens=false,meniscus=false,depthLighting=false,shaftBlocker,focusedShafts=false,lighting}:DivePassOptions={}){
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
    const dome=meniscus==='dome'
    const size=vec2(textureSize(image))
    const ray=interfaceRay(!!stencil,!!meniscus,dome)({...stencil?.args,st:uv(),world,eye,level,t,
      ...(dome?{textureSizePx:size}:{})}) as Node<'vec3'>
    const st=meniscus?ray.xy:uv()
    // At depth discontinuities pair colour with its own depth texel.
    // A neighbourhood maximum erodes thin fins, stems and rigging.
    const buffer=scenePass.getTextureNode('depth')
    const depth=buffer.sample(st).r
    const nearest=st.mul(size).floor().add(.5).div(size)
    const center=meniscus?depth.fwidth().greaterThan(.0005).select(image.sample(nearest).rgb,image.sample(st).rgb):image.sample(st).rgb
    const rgb=meniscus?defocus(st,uv(),ray.z,t,center,image,image) as Node<'vec3'>:center
    const blocker=shaftBlocker&&map?uniform(shaftBlocker):null
    const focused=!!map&&focusedShafts
    const pixel=volume(!!map,!!meniscus,dome,!!clock,depthLighting,!!blocker,focused)({st,gap:ray.z,rgb,
      ...(focused?{pixel:uv().mul(size).floor()}:{}),
      ...(blocker?{blocker}:{}),...(clock?{age,image,lensSampler:image}:{}),...(dome&&clock?{clock:t}:{}),
      sun:live?.sun??vec3(...SUN.reef).normalize(),key:live?.key??vec3(1),
      deep:live?.deep??(depthLighting?vec3(.003,.105,.231):vec3(.006,.143,.233)),
      extinction:live?.absorption??(depthLighting?vec3(.185,.106,.085):vec3(.181,.083,.062)),
      scatter:live?.scatter??vec3(.58,1,.84),
      depth,world,eye,...(map?{fluxMap:map,smp:map}:{t})}) as Node<'vec3'>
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
