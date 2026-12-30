import {asset,required,sample as preview} from './first-assets'
import {opening as initialRead,detail as loadDetail} from './preload'
import {
  Color, DataTexture, HalfFloatType, LinearFilter, NodeMaterial, QuadMesh, RenderTarget, RepeatWrapping, Texture, Vector3,
  type MeshBasicNodeMaterial, type Node, type WebGPURenderer,
} from 'three/webgpu'
import {cameraPosition,float,Fn,If,mix,positionWorld,texture,uniform,uv,vec3,vec4,wgslFn} from 'three/tsl'

import type {createOceanSky,SkyStyle} from '../src'

const skies={
  moon:new URL('./assets/sky-moon.webp',import.meta.url),
  overcast:new URL('./assets/sky-overcast.webp',import.meta.url),
  day:new URL('./assets/sky-day.webp',import.meta.url),
  dusk:new URL('./assets/sky-dusk.webp',import.meta.url),
  evening:new URL('./assets/sky-evening.webp',import.meta.url),
}
type Sky=keyof typeof skies
// Tangent of the solar elevation in the capture. Each upper hemisphere
// is centred on the source azimuth, with any visible disc filled from its aureole.
const elevations={moon:.247,overcast:.429,day:1.109,dusk:.128,evening:.109}
const radiance=wgslFn(`fn skyRadiance(ray:vec3f,sun:vec3f,tint:vec3f,elevation:f32,level:f32,
    disc:f32,lunar:f32,storm:f32,time:f32,image:texture_2d<f32>,smp:sampler)->vec3f{
  let h=max(0.,ray.y);
  let range=length(ray.xz);
  let bearing=atan2(ray.z*sun.x-ray.x*sun.z,dot(sun.xz,ray.xz));
  let scale=elevation*length(sun.xz)/sun.y;
  // Keep the moon's aureole circular. Match its latitude with a
  // rotation near the source and blend back to the horizon mapping.
  let latitude=atan2(h,max(.001,range));
  let delta=atan(elevation)-asin(clamp(sun.y,-1.,1.));
  let y=mix(atan2(h*scale,max(.001,range)),latitude+delta,
    lunar*smoothstep(.0,.083,h)*(1.-smoothstep(.16,.51,h)));
  let angle=length(ray-sun);
  // Slow rotation around the vertical. Pin the aureole to the key.
  let wind=(1.-lunar)*.014*sin(.021*time)*smoothstep(.05,.46,angle);
  let st=vec2f(.5+.15915494*(bearing+wind),1.-.63661977*y);
  let encoded=textureSampleLevel(image,smp,st,level).rgb;
  let raw=(exp2(encoded*10.)-1.)*tint/24.;
  if(lunar>.5){
    return mix(vec3f(.004,.009,.016),raw/(1.+1.6*raw),smoothstep(-.1,.01,ray.y));
  }
  // The broad aureole includes flare from the capture. Limit the
  // diffuse energy here before adding the resolved solar image.
  // Keep the warm aerosol lobe local to a low sun. A high daytime
  // source must not introduce red light along the entire horizon.
  let low=(1.-smoothstep(.14,.38,sun.y))*(1.-storm);
  let forward=exp(-1.45*angle*angle);
  let sky=raw/(1.+(.044+.138*low)*dot(raw,vec3f(.24,.68,.08)));
  let blue=vec3f(.246,.532,.795)+forward*vec3f(.21,.225,.225);
  let dusk=mix(vec3f(.24,.363,.492),vec3f(.86,.325,.154),forward);
  let haze=mix(mix(blue,dusk,low),vec3f(.147,.185,.196),storm);
  let air=mix(haze*(.84+.27*exp(-3.*angle)),sky,.19+.81*smoothstep(.0,.088,h));
  // The analytic sun lives only on the sky. Water integrates the
  // source separately over its facet distribution, including shadow.
  let limb=1.-smoothstep(.004,.0056,angle);
  let direct=mix(vec3f(1.,.49,.163),vec3f(1.,.97,.886),smoothstep(.09,.61,sun.y));
  let blocked=1.-smoothstep(-.22,.008,ray.y);
  let horizon=mix(air,vec3f(.014,.031,.045),.84*blocked);
  return horizon+direct*disc*limb;
}`)

function loadSky(kind:Sky){
  const controller=new AbortController()
  const {signal}=controller
  const blank=new DataTexture(new Uint8Array([96,111,125,255]),1,1)
  blank.magFilter=blank.minFilter=LinearFilter
  blank.wrapS=RepeatWrapping
  blank.needsUpdate=true
  let map:Texture|undefined
  async function load(small?:Blob){
    const blob=small??await (await asset(skies[kind],signal)).blob()
    const bitmap=await createImageBitmap(blob,{colorSpaceConversion:'none'})
    if(signal.aborted){bitmap.close();return}
    const map=new Texture(bitmap)
    map.flipY=false
    map.wrapS=RepeatWrapping
    map.needsUpdate=true
    return map
  }
  const small=preview('sky-'+kind)
  const initial=small?initialRead(load(small).then(value=>{map=value})):undefined
  const ready=(required(skies[kind])?initialRead(load()):loadDetail(load)).then(texture=>{
    if(map){map.dispose();(map.image as ImageBitmap).close()}
    if(signal.aborted){texture?.dispose();(texture?.image as ImageBitmap|undefined)?.close()}
    else map=texture
  }).catch(error=>{
    if(!signal.aborted)console.warn('Sky unavailable',error)
  })
  return {
    ready,
    initial,
    get image(){return map??blank},
    dispose(){
      controller.abort()
      if(map){map.dispose();(map.image as ImageBitmap).close()}
      blank.dispose()
    },
  }
}

export function panorama(kind:Sky,direction:Vector3,gain:readonly [number,number,number],enabled=true){
  if(!enabled||typeof window==='undefined')return
  const source=loadSky(kind)
  const binding=texture(source.image),sun=vec3(direction.clone().normalize()),time=uniform(0)
  void source.initial?.then(()=>{binding.value=source.image})
  const tint=vec3(...gain)
  function sample(ray:Node<'vec3'>,visible=false){
    return radiance({ray,sun,tint,time,lunar:float(kind==='moon'?1:0),elevation:float(elevations[kind]),
      disc:float(visible&&(kind==='day'||kind==='dusk')?64:0),
      storm:float(kind==='overcast'?1:0),level:float(visible?0:3.6),
      image:binding,smp:binding}) as Node<'vec3'>
  }
  const background=sample(positionWorld.sub(cameraPosition).normalize(),true)
  return {
    ready:source.ready.then(()=>{binding.value=source.image}),background,
    environment:(ray:Node<'vec3'>)=>sample(ray),
    install(material:MeshBasicNodeMaterial){material.colorNode=background},
    update(t:number){time.value=t},
    dispose:source.dispose,
  }
}

// An equal-area disc keeps the rough reflection cone continuous across
// north. Extend the disc below the horizon to include the opposing wave.
// Evaluate the moving atmosphere once per direction, before integrating
// the four spectral facets and the aerial perspective in the water pass.
const direction=wgslFn(`fn domeRay(st:vec2f)->vec3f{
  let p=(st-.5)/.365;
  let d=min(1.98,dot(p,p));
  let q=p*sqrt((2.-d)*d/max(.000001,dot(p,p)));
  return vec3f(q.x,1.-d,q.y);
}`)
const project=wgslFn(`fn domeUV(ray:vec3f)->vec2f{
  return .5+.365*ray.xz*inverseSqrt(max(.01,1.+ray.y));
}`)

// Frame the low sun in a tear in the cloud base. The moving lower
// deck modulates the optical thickness of the gap in both views.
const opening=wgslFn(`fn opening(ray:vec3f,sun:vec3f,deck:vec3f,cloud:vec3f,clear:vec3f)->vec3f{
  let delta=ray-sun;
  let r=length(delta*vec3f(2.35,9.3,2.35));
  let edge=r+.41-.83*smoothstep(.056,.38,deck.g)-.27*smoothstep(.072,.23,cloud.g);
  let window=(1.-smoothstep(.49,1.21,edge))*smoothstep(-.03,.081,ray.y);
  let lining=exp(-3.*r*r)+.19*exp(-9.*(edge-.87)*(edge-.87));
  let dark=mix(deck,cloud,.69)*vec3f(.69,.89,1.04);
  return mix(dark,clear,.68*window)+vec3f(.64,.373,.184)*lining;
}`)

// Only the filtered map is bound in the water pass to leave room for hull reflections.
// Keep the moving lower deck in storms and sample the same high clouds
// for the background and the four reflection directions.
export function weatherSkies(enabled:boolean|'storm',broken=false,squall=false){
  if(!enabled||typeof window==='undefined')return
  // The harbour run never selects daylight. Its cloud gaps still sample
  // the upper evening sky, so keep that second map.
  const overcast=loadSky('overcast')
  const maps={storm:overcast,day:enabled==='storm'?overcast:loadSky('day'),sunset:loadSky('evening')}
  const sources=Array.from(new Set(Object.values(maps)))
  const binding=texture(maps.storm.image)
  const upper=texture(maps.sunset.image)
  const time=uniform(0),storm=uniform(1),disc=uniform(0),elevation=uniform(elevations.overcast)
  const tint=uniform(new Vector3())
  const deepColor=new Color(),scattering=new Color()
  const dome=new RenderTarget(512,512,{type:HalfFloatType,depthBuffer:false})
  const lookup=texture(dome.texture)
  const shader=new NodeMaterial()
  shader.depthTest=shader.depthWrite=shader.toneMapped=false
  const quad=new QuadMesh(shader)
  let sea:ReturnType<typeof createOceanSky>
  function sample(ray:Node<'vec3'>,deck:Node<'vec3'>,visible=false){
    const sky=radiance({ray,lunar:float(0),sun:sea.sun,tint,time,elevation,storm,disc:visible?disc:float(0),
      level:float(visible?0:3.6),image:binding,smp:binding}) as Node<'vec3'>
    const rgb=sky.toVar()
    If(storm.greaterThan(.5),()=>{
      if(broken){
        const clear=radiance({ray,lunar:float(0),sun:sea.sun,tint:vec3(.82,.79,.72),time,
          elevation:float(elevations.evening),storm:float(0),disc:float(0),
          level:float(visible?0:3.6),image:upper,smp:upper}) as Node<'vec3'>
        rgb.assign(opening({ray,sun:sea.sun,deck,cloud:sky,clear}) as Node<'vec3'>)
        // Separate the dark cloud bases from the bright horizon as the
        // cutter turns away from the gap. Apply the same curve at sea.
        if(squall)rgb.mulAssign(rgb.g.smoothstep(.03,.16).mul(.41).add(.59))
      }else rgb.assign(mix(deck,sky,.57))
    })
    return rgb
  }
  // The spectral step resets sky radiance. Apply the transmitted key
  // before each draw, including the cached reflection hemisphere.
  function key(){
    if(broken&&storm.value)sea.sunColor.value.setRGB(.66,.52,.34)
  }
  return {
    deepColor,scattering,key,
    ready:Promise.all(sources.map(source=>source.ready)).then(()=>{}),
    environment:(ray:Node<'vec3'>)=>lookup.sample(project({ray}) as Node<'vec2'>).level(float(0)).rgb,
    install(sky:typeof sea){
      sea=sky
      shader.fragmentNode=Fn(()=>{
        const ray=(direction({st:uv()}) as Node<'vec3'>).toVar()
        return vec4(sample(ray,sea.reflection(ray)),1)
      })()
      const material=sea.mesh.material
      const original=material.colorNode as Node<'vec3'>
      material.colorNode=Fn(()=>sample(positionWorld.sub(cameraPosition).normalize(),original,true))()
    },
    update(renderer:WebGPURenderer,t:number,style:SkyStyle){
      time.value=t
      storm.value=style==='storm'?1:0
      disc.value=style==='day'?64:0
      elevation.value=elevations[style==='day'?'day':style==='sunset'?'evening':'overcast']
      binding.value=maps[style].image
      upper.value=maps.sunset.image
      key()
      if(style==='day'){
        tint.value.set(.72,1.02,1.09)
        deepColor.setRGB(.002,.042,.093)
        scattering.setRGB(.023,.652,.569)
      }else if(style==='sunset'){
        tint.value.set(.91,.54,.39)
        deepColor.setRGB(.002,.085,.154)
        scattering.setRGB(.037,.308,.468)
      }else{
        tint.value.set(.092,.116,.129)
        deepColor.setRGB(.008,.031,.041)
        if(broken)scattering.setRGB(.025,.54,.49)
        else scattering.setRGB(.14,.18,.18)
      }
      const previous=renderer.getRenderTarget()
      const face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
      try{
        renderer.setRenderTarget(dome)
        quad.render(renderer)
      }finally{renderer.setRenderTarget(previous,face,level)}
    },
    dispose(){
      for(const source of sources)source.dispose()
      dome.dispose()
      shader.dispose()
    },
  }
}
