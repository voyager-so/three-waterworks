import {frontLight} from './front.js'
import {bindLighting,type WaterLightingOptions} from '../lighting.js'
import { noiseVolume } from '../noise-volume.js'
import { type WebGPURenderer,
  BackSide, Color, Mesh, MeshBasicNodeMaterial,
  SphereGeometry, Vector3, Vector4, type Node, type Scene,
} from 'three/webgpu'
import { cameraPosition, float, positionGeometry, positionWorld, texture3D, uniform, wgsl, wgslFn } from 'three/tsl'

export type SkyStyle='storm'|'sunset'|'day'

// Density, extinction, cloud speed in km/s, cold front strength.
const weather={
  storm:  {shape:[.411,12.7,.026,1],sun:[-.52,.31,-.853]},
  sunset: {shape:[.573,9.4,.009,0],sun:[-.52,.088,-.853]},
  day:    {shape:[.604,9.4,.013,0],sun:[-.52,.51,-.853]},
} as const

// Linear radiance for ACESFilmicToneMapping at exposure 1. Air mass includes
// a curvature term so both the sky and its mirror stay finite at the horizon.
const atmosphere=wgsl(`
${frontLight}
// Diffuse overcast (CIE traditional gradation) under a broken deck.
// Use the same angular field for direct sight, haze and water. Rain
// scatters light from a broad opening in the direction of the sun.
fn overcastLight(ray:vec3f,sun:vec3f)->vec3f{
  let y=max(0.,ray.y);
  let mu=saturate(dot(ray,sun));
  let dome=vec3f(.132,.128,.127)*(1.+2.*y);
  let opening=vec3f(.16,.18,.215)*pow(mu,10.);
  return dome+opening;
}

// Perspective compresses the underside of each sheet toward the horizon.
// Suppress fine structure as the reflection footprint widens.
fn stratus(ray:vec3f,sun:vec3f,wind:vec3f,blur:f32,volume:texture_3d<f32>,smp:sampler)->vec3f{
  let y=max(0.,ray.y);
  let base=overcastLight(ray,sun);
  if(y<=0.){return base;}
  let front=textureSampleLevel(volume,smp,ray*vec3f(.49,1.1,.52)+wind*.08,0.);
  let uv=ray.xz*.18/(y+.16)+wind.xz*.09+.059*(front.rg-.5);
  let broad=textureSampleLevel(volume,smp,vec3f(uv,.52),0.);
  let detail=1.-smoothstep(0.,.14,blur);
  var cloud=.50*broad.r+.29*broad.a+.21*front.r-.5;
  // Broad reflection cones have already averaged the two fine octaves.
  if(detail>0.){
    let middle=textureSampleLevel(volume,smp,vec3f(uv*2.7+wind.xz*.08+.23*broad.r,.17),0.);
    let fine=textureSampleLevel(volume,smp,vec3f(uv*7.9+.31*middle.r,.68),0.);
    cloud+=detail*(.43*(middle.r-.5)+.19*(fine.g-.5));
  }
  let optical=smoothstep(-.32,.23,cloud);
  let veil=smoothstep(.0,.022+.088*front.r,y);
  let shade=mix(.87,.24,optical);
  let light=mix(vec3f(1.06,.99,.93),vec3f(.89,.97,1.12),smoothstep(.26,.67,front.a));
  return base*mix(vec3f(1.),light*mix(shade,.82,.67*(1.-detail)),veil);
}

fn marineAir(ray:vec3f,sun:vec3f,key:vec3f,storm:f32,disc:f32,blur:f32,low:f32)->vec3f{
  if(storm*low<0.){return frontAir(ray,sun,blur);}
  if(storm*low>.5){return overcastLight(ray,sun);}
  let y=saturate(ray.y);
  let mu=saturate(dot(ray,sun));
  let twilight=(1.-smoothstep(.03,.4,sun.y))*(1.-storm);
  let mass=inverseSqrt(.0041+y*y);
  let rayleigh=vec3f(.095,.202,.441);
  let extinction=rayleigh+vec3f(.071+.15*storm);
  let lost=1.-exp(-extinction*mass);
  let blue=mix(vec3f(.34,.57,.84),vec3f(.092,.128,.172),storm)*(1.-twilight*.83);
  let amber=vec3f(.94,.195,.028)*twilight;
  let mist=mix(vec3f(.56,.666,.79),vec3f(.269,.333,.392),storm);
  let warm=amber*(.55+.7*mu)*exp(-y*4.3);
  let horizon=mist*(1.-.95*twilight)+warm;
  let phase=(.72+.42*mu*mu);
  let sky=mix(lost*blue*phase,horizon,exp(-y*(7.6-4.*storm)));
  let aerosol=.0031/pow(1.027-mu,1.39);
  // Convolve the two small-angle solar lobes with the reflection cone.
  // The direct sky and the distance haze see the original radiance.
  let width=1.+vec2f(270.,1300.)*blur*blur;
  let halo=.57*pow(mu,270./width.x)/width.x+2.2*pow(mu,1300./width.y)/width.y;
  let solar=disc*52.*smoothstep(.99994,.999977,mu);
  // A broad patch of luminous cloud replaces the solar disc in a storm.
  let patchLight=vec3f(.32,.35,.38);
  return sky+storm*patchLight*pow(mu,14.)+key*(aerosol+halo+solar)*(1.-storm);
}

// Hash the unit sphere directly. Using only ray.xy makes front and back
// coincide, and collapses a dimension at grazing azimuths.
fn marineJitter(ray:vec3f)->f32 {
  let cell=vec3u(floor((ray+vec3f(1.))*4601.))*vec3u(1597334677u,3812015801u,2798796415u);
  var h=cell.x^cell.y^cell.z;
  h=(h^(h>>16u))*2246822519u;
  h=(h^(h>>13u))*3266489917u;
  return f32((h^(h>>16u))>>8u)*(1./16777216.)-.5;
}

// Curved layers starting at 0.8 to 1.3 km above the observer. The upper fibres and
// cumulus field travel at different velocities. Optical depth is integrated
// front to back, retaining a bright edge where the sun grazes thin vapour.
fn marineSky(ray:vec3f,sun:vec3f,key:vec3f,cfg:vec4f,low:f32,t:f32,
  volume:texture_3d<f32>,smp:sampler)->vec3f {
  let storm=cfg.w;
  if(storm*low<0.){return stormFront(ray,sun,t,volume,smp);}
  let y=max(.0,ray.y);
  let mu=saturate(dot(ray,sun));
  let dusk=(1.-storm)*(1.-smoothstep(.03,.39,sun.y));
  var air=marineAir(ray,sun,key,storm,1.,0.,low);
  if(y<=0.){return air;}
  let wind=vec3f(-.89,.024,-.45)*(cfg.z*t);
  // Virga trails beneath distant squalls. Share the actual humidity
  // field with the clouds, but shear the streaks downwind as they fall.
  if(storm>.01 && y<.23){
    let curtain=(ray.xz*7.9+wind.xz+vec2f(.41,.16)*(.93-y*4.))*.071;
    let wet=textureSampleLevel(volume,smp,vec3f(curtain.x,.103,curtain.y),0.);
    let veil=textureSampleLevel(volume,smp,vec3f(curtain*5.3,.23),0.);
    let front=smoothstep(.412,.719,wet.r*.59+wet.a*.41+.095*(veil.g-.5));
    let head=smoothstep(.0,.033,y)*(1.-smoothstep(.112,.23,y));
    air=mix(air,vec3f(.049,.069,.091),head*front*.74);
  }
  let cirrus=ray.xz*vec2f(.103,.31)/(y+.063)+wind.xz*.18;
  let fibres=textureSampleLevel(volume,smp,vec3f(cirrus,.23),0.);
  let fine=textureSampleLevel(volume,smp,vec3f(cirrus*2.7+fibres.rr*.28,.73),0.);
  let wisps=smoothstep(.56,.79,.71*fibres.r+.29*fine.g);
  let high=mix(air,vec3f(.17,.21,.32)+key*(.48+.36*mu),wisps*.63*smoothstep(0.,.23,y));
  let thickness=(1.69+storm*.53)*(.61+.39*smoothstep(.02,.47,y));
  let slant=inverseSqrt(y*y+.0064);
  // The low sheet obscures most of the volume behind it.
  let count=select(28,16,storm*low>.5);
  let span=slant*thickness;
  let start=slant*(1.28-.49*storm);
  // Warp in angular coordinates. Scaling the displacement lookup
  // by slant projected a long column of noise onto a few sky rows.
  let offset=textureSampleLevel(volume,smp,ray*.84+wind*.11,0.);
  let shift=wind+(offset.rgb-vec3f(.5,.5,.7))*.244;
  // Uniform height slices slide quickly through the texture along adjacent
  // rows near the horizon. Anchor the march to radial shells around 8 km.
  // Log spacing keeps the step proportional to the sample footprint.
  let logStep=log(1.+span/start)/f32(count);
  let ratio=exp(logStep);
  let phase=log(start/8.)/logStep;
  var radius=start*exp((.5+round(phase)-phase+.04*marineJitter(ray))*logStep);
  let silver=.25+1.35*storm*pow(mu,9.)+.59*pow(mu,7.)+1.65*pow(mu,57.);
  let cold=mix(vec3f(.155,.192,.245),mix(vec3f(.023,.033,.048),vec3f(.049,.052,.059),low),storm);
  let ambient=mix(cold,vec3f(.072,.029,.069),dusk);
  var transmission=1.;
  var light=vec3f(0.);
  for(var i=0;i<count;i++){
    let ds=radius*logStep;
    let f=(radius-start)/span;
    let q=shift+ray*radius;
    radius*=ratio;
    let uvw=q*vec3f(.071,.088,.071);
    let field=textureSampleLevel(volume,smp,uvw,0.);
    let envelope=smoothstep(.0,.24,f)*(1.-smoothstep(.45,1.,f));
    let cover=field.r+.64*(field.a-.5)+.13*envelope-cfg.x-.095;
    if(cover< -.145){continue;}
    let curl=textureSampleLevel(volume,smp,uvw*3.49+wind*.044+field.g*.087,0.);
    let grain=textureSampleLevel(volume,smp,uvw*8.1+wind*.12+curl.g*.044,0.);
    var erosion=.27*(curl.g-.5)+.147*(curl.b-.68)+.095*(field.b-.69)+.16*(grain.g-.5);
    // A 0.07–0.32 km step spans 3–15 texels of the fine erosion
    // octave. Taper unresolved fluctuations back toward the mean.
    // Preserve some thin edge coverage lost to the density clamp.
    let blur=smoothstep(.07,.32,ds);
    let edge=1.-smoothstep(-.025,.12,cover);
    erosion+=blur*(.11*(.5-grain.g)+.05*(.68-curl.b)+.05*(.5-curl.g)+.004+.009*edge);
    let rho=saturate((cover+erosion)*3.53)*envelope*smoothstep(-.145,-.071,cover);
    if(rho<.002){continue;}
    let opacity=1.-exp(-ds*cfg.y*rho);
    let probe=textureSampleLevel(volume,smp,uvw+sun*.041,0.);
    let near=saturate((probe.r+.48*(probe.a-.5)+.15*envelope-cfg.x-.095)*3.63);
    var shadow=near*.76+rho*.16;
    let far=textureSampleLevel(volume,smp,uvw+sun*.121,0.);
    shadow+=.55*saturate((far.r+.48*(far.a-.5)-cfg.x+.016)*3.63);
    let shade=exp(-shadow*3.74);
    let powder=1.-exp(-rho*4.);
    let direct=key*(.024+silver*shade+.67*powder*sqrt(shade))*(1.+1.45*erosion);
    let indirect=ambient*(.36+1.43*f+.59*(1.-rho))*(1.+1.21*erosion);
    let haze=1.-exp(-.021*length(q-wind)*(.98+.47*storm));
    let color=mix(indirect+direct,min(air,vec3f(.72,.79,1.05)),haze);
    light+=transmission*opacity*color;
    transmission*=1.-opacity;
    if(transmission<.009){break;}
  }
  // Low overcast meets the marine layer within a few milliradians.
  if(storm*low>.5){
    let deck=stratus(ray,sun,wind,0.,volume,smp);
    return mix(deck,light+transmission*high,.43*smoothstep(.0,.25,y));
  }
  return mix(air,light+transmission*high,smoothstep(.0,.091,y));
}`)

const direct=wgslFn(`fn oceanSky(p:vec3f,eye:vec3f,sun:vec3f,key:vec3f,cfg:vec4f,low:f32,t:f32,
  volume:texture_3d<f32>,smp:sampler)->vec3f{
  return marineSky(normalize(p-eye),sun,key,cfg,low,t,volume,smp);
}`,[atmosphere])
const hazeColor=wgslFn(`fn marineHaze(ray:vec3f,sun:vec3f,key:vec3f,cfg:vec4f,low:f32)->vec3f{
  return marineAir(normalize(ray),sun,key,cfg.w,0.,0.,low);
}`,[atmosphere])
const reflected=wgslFn(`fn mirroredSky(ray:vec3f,sun:vec3f,key:vec3f,cfg:vec4f,low:f32,t:f32,
  volume:texture_3d<f32>,smp:sampler,spread:f32)->vec3f{
  let r=normalize(ray);
  let blur=min(.6,1.45*spread);
  // Integrate the occluding horizon with the same cone as the clouds.
  // A downward ray sees a dim second bounce from the opposing wave.
  let blocked=1.-smoothstep(-.19-blur,.04+blur,r.y);
  let body=mix(vec3f(.009,.03,.039),vec3f(.004,.043,.057),cfg.w)*(.49+.47*key);
  if(cfg.w*low<0.){return mix(frontAir(r,sun,blur),body,blocked*.91);}
  if(cfg.w*low>.5){
    let deck=stratus(r,sun,vec3f(-.89,.024,-.45)*(cfg.z*t),blur,volume,smp);
    return mix(deck,body,blocked*.77);
  }
  let air=marineAir(r,sun,key,cfg.w,0.,blur,low);
  // A reflected pixel spans many cloud samples. Project the cone onto
  // the middle of the cumulus layer and average the large-scale humidity
  // before testing for cover. Avoid thresholding individual march steps,
  // which draws dark contours around bright cloud reflections.
  let slant=inverseSqrt(.021+r.y*r.y+blur*blur);
  let centre=r*(2.03-.38*cfg.w)*slant+vec3f(-.89,.024,-.45)*(cfg.z*t);
  let uvw=centre*vec3f(.071,.088,.071);
  let span=min(.12,.012+.18*slant*blur);
  let field=textureSampleLevel(volume,smp,uvw,0.);
  let near=textureSampleLevel(volume,smp,uvw-span*r,0.);
  let far=textureSampleLevel(volume,smp,uvw+span*r,0.);
  let humidity=.5*field+.25*(near+far);
  let cover=humidity.r+.64*(humidity.a-.5)-cfg.x;
  let opacity=smoothstep(-.13-span,.17+span,cover)*smoothstep(-blur,.21+blur,r.y);
  let cold=mix(vec3f(.155,.192,.245),mix(vec3f(.023,.033,.048),vec3f(.049,.052,.059),low),cfg.w);
  let ambient=mix(vec3f(.072,.029,.069),cold,max(cfg.w,smoothstep(.03,.39,sun.y)));
  let mu=saturate(dot(r,sun));
  let cloud=ambient+key*(.34+.63*pow(mu,6.)+4.6*cfg.w*pow(mu,12.))*(1.-saturate(cover*2.));
  let sky=mix(air,cloud,opacity*.84);
  let incidence=min(1.,sqrt(.04+r.y*r.y+blur*blur));
  let fresnel=.0204+.9796*pow(1.-incidence,5.);
  return mix(sky,body,blocked*(1.-fresnel));
}`,[atmosphere])

/** Shared sky and filtered reflection. The water supplies its own
 * sun-glint BRDF so we exclude the resolved disc from its environment. */
export interface OceanSkyOptions {
  style?:SkyStyle
  /** Bring low overcast to the horizon in storm lighting. */
  lowOvercast?:boolean
  /** Backlit gap in the storm deck. Low overcast takes precedence. */
  stormFront?:boolean
  lighting?:WaterLightingOptions
  direction?:Vector3
}

export function createOceanSky(scene:Scene,options:OceanSkyOptions={}){
  const atmosphere=makeOceanSky(options)
  scene.add(atmosphere.mesh)
  return atmosphere
}

/** Detached for owners which already attach a sky mesh. */
export function makeOceanSky(options:OceanSkyOptions={}){
  return filteredOceanSky(options).sky
}

// The water-only sampler accepts the local lobe without binding mesh
// attributes into the public sky, which can also shade other objects.
export function filteredOceanSky({style='storm',lighting,direction,lowOvercast=false,stormFront=false}:OceanSkyOptions={}){
  const live=bindLighting(lighting)
  if(!Object.hasOwn(weather,style))throw new RangeError('Unknown sky style')
  const texture=noiseVolume(),volume=texture3D(texture)
  const front=stormFront&&!lowOvercast
  const solar=(style:SkyStyle)=>front&&style==='storm'?[-.29,.119,-.95]:weather[style].sun
  const sun=live?.sun??uniform(new Vector3().fromArray(solar(style)).normalize())
  const sunColor=live?.key??uniform(new Color())
  const t=uniform(0),cfg=uniform(new Vector4(...weather[style].shape))
  const low=float(front?-1:Number(lowOvercast))
  const args={sun,key:sunColor,t,cfg,low,volume,smp:volume}
  const material=new MeshBasicNodeMaterial({side:BackSide,depthWrite:false,fog:false})
  material.positionNode=positionGeometry.add(cameraPosition)
  material.colorNode=direct({p:positionWorld,eye:cameraPosition,...args}) as Node<'vec3'>
  const sky=new Mesh(new SphereGeometry(60,32,16),material)
  sky.frustumCulled=false
  sky.renderOrder=-1000
  sky.name='Marine atmosphere'
  let disposed=false
  function update(seconds:number,next:SkyStyle=style,direction?:Vector3){
    if(disposed)throw new Error('Sky has been disposed')
    if(!Object.hasOwn(weather,next))throw new RangeError('Unknown sky style')
    if(!Number.isFinite(seconds))throw new RangeError('Invalid sky time')
    if(direction&&(!Number.isFinite(direction.lengthSq())||direction.lengthSq()===0))
      throw new RangeError('Invalid sun direction')
    if(next!==style){
      style=next
      if(!live?.sun)sun.value.fromArray(solar(style)).normalize()
      cfg.value.fromArray(weather[style].shape)
    }
    if(direction&&!live?.sun)sun.value.copy(direction).normalize()
    const y=sun.value.y
    const k=1/Math.hypot(y,.07)-1
    const brightness=Math.max(0,Math.min(1,1+12*y))*(style==='storm'?(front?.39:.068):1.11)
    if(!live?.key&&style==='storm'){
      if(lowOvercast)sunColor.value.setRGB(brightness,.96*brightness,.89*brightness)
      else sunColor.value.setRGB(.84*brightness,.94*brightness,brightness)
    }
    else if(!live?.key)sunColor.value.setRGB(brightness*Math.exp(-.033*k),brightness*Math.exp(-.167*k),brightness*Math.exp(-.39*k))
    t.value=seconds
  }
  update(0,style,direction)
  const sample=(ray:Node<'vec3'>,spread:Node<'float'>)=>reflected({ray,spread,...args}) as Node<'vec3'>
  const result={
    mesh:sky,sun,sunColor,storm:cfg.w,
    get time(){return t.value},
    update(_renderer:WebGPURenderer,seconds:number,inputs:Pick<OceanSkyOptions,'style'|'direction'>={}){
      update(seconds,inputs.style,inputs.direction)
    },
    haze:(ray:Node<'vec3'>)=>hazeColor({ray,sun,key:sunColor,cfg,low}) as Node<'vec3'>,
    reflection:(ray:Node<'vec3'>)=>sample(ray,float(.045)),
    dispose(){
      if(disposed)return
      disposed=true
      sky.removeFromParent()
      sky.geometry.dispose()
      material.dispose()
      texture.dispose()
    },
  }
  return {sky:result,sample}
}
