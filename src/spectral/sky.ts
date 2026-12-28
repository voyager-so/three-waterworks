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
  storm:  {shape:[.445,12.7,.026,1],sun:[-.52,.31,-.853]},
  sunset: {shape:[.573,9.4,.009,0],sun:[-.52,.088,-.853]},
  day:    {shape:[.604,9.4,.013,0],sun:[-.52,.57,-.853]},
} as const

// Linear radiance for ACESFilmicToneMapping at exposure 1. Air mass includes
// a curvature term so both the sky and its mirror stay finite at the horizon.
const atmosphere=wgsl(`
fn marineAir(ray:vec3f,sun:vec3f,key:vec3f,storm:f32,disc:f32,blur:f32)->vec3f{
  let y=saturate(ray.y);
  let mu=saturate(dot(ray,sun));
  let twilight=1.-smoothstep(.03,.4,sun.y);
  let mass=inverseSqrt(.0041+y*y);
  let rayleigh=vec3f(.095,.202,.441);
  let extinction=rayleigh+vec3f(.071+.15*storm);
  let lost=1.-exp(-extinction*mass);
  let blue=vec3f(.19,.68,1.26)*(1.-twilight*.83);
  let amber=vec3f(.94,.195,.028)*twilight;
  let mist=mix(vec3f(.65,.84,.98),vec3f(.27,.57,.52),storm);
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
  return sky+key*(aerosol+halo+solar);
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
fn marineSky(ray:vec3f,sun:vec3f,key:vec3f,cfg:vec4f,t:f32,
  volume:texture_3d<f32>,smp:sampler)->vec3f {
  let storm=cfg.w;
  let y=max(.0,ray.y);
  let mu=saturate(dot(ray,sun));
  let dusk=1.-smoothstep(.03,.39,sun.y);
  var air=marineAir(ray,sun,key,storm,1.,0.);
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
    air=mix(air,vec3f(.037,.096,.103),head*front*.74);
  }
  let cirrus=ray.xz*vec2f(.103,.31)/(y+.063)+wind.xz*.18;
  let fibres=textureSampleLevel(volume,smp,vec3f(cirrus,.23),0.);
  let fine=textureSampleLevel(volume,smp,vec3f(cirrus*2.7+fibres.rr*.28,.73),0.);
  let wisps=smoothstep(.56,.79,.71*fibres.r+.29*fine.g);
  let high=mix(air,vec3f(.17,.21,.32)+key*(.48+.36*mu),wisps*.63*smoothstep(0.,.23,y));
  let thickness=(1.69+storm*.53)*(.61+.39*smoothstep(.02,.47,y));
  let slant=inverseSqrt(y*y+.0064);
  let count=28;
  let span=slant*thickness;
  let start=slant*(1.28-.49*storm);
  let offset=textureSampleLevel(volume,smp,ray*slant*.24+wind*.11,0.);
  let shift=wind+(offset.rgb-vec3f(.5,.5,.7))*.244;
  // Uniform height slices slide quickly through the texture along adjacent
  // rows near the horizon. Anchor the march to radial shells around 8 km.
  // Log spacing keeps the step proportional to the sample footprint.
  let logStep=log(1.+span/start)/f32(count);
  let ratio=exp(logStep);
  let phase=log(start/8.)/logStep;
  var radius=start*exp((.5+round(phase)-phase+.04*marineJitter(ray))*logStep);
  let silver=.25+.59*pow(mu,7.)+1.65*pow(mu,57.);
  let cold=mix(vec3f(.129,.201,.34),vec3f(.013,.033,.037),storm);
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
  return mix(air,light+transmission*high,smoothstep(.0,.091,y));
}`)

const direct=wgslFn(`fn oceanSky(p:vec3f,eye:vec3f,sun:vec3f,key:vec3f,cfg:vec4f,t:f32,
  volume:texture_3d<f32>,smp:sampler)->vec3f{
  return marineSky(normalize(p-eye),sun,key,cfg,t,volume,smp);
}`,[atmosphere])
const hazeColor=wgslFn(`fn marineHaze(ray:vec3f,sun:vec3f,key:vec3f,cfg:vec4f)->vec3f{
  return marineAir(normalize(ray),sun,key,cfg.w,0.,0.);
}`,[atmosphere])
const reflected=wgslFn(`fn mirroredSky(ray:vec3f,sun:vec3f,key:vec3f,cfg:vec4f,t:f32,
  volume:texture_3d<f32>,smp:sampler,spread:f32)->vec3f{
  let r=normalize(ray);
  let blur=min(.6,1.45*spread);
  // Integrate the occluding horizon with the same cone as the clouds.
  // A downward ray sees a dim second bounce from the opposing wave.
  let blocked=1.-smoothstep(-.19-blur,.04+blur,r.y);
  let body=vec3f(.004,.043,.057)*(.49+.47*key);
  let air=marineAir(r,sun,key,cfg.w,0.,blur);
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
  let cold=mix(vec3f(.13,.2,.34),vec3f(.016,.043,.046),cfg.w);
  let ambient=mix(vec3f(.072,.029,.069),cold,smoothstep(.03,.39,sun.y));
  let mu=saturate(dot(r,sun));
  let cloud=ambient+key*(.34+.63*pow(mu,6.))*(1.-saturate(cover*2.));
  let sky=mix(air,cloud,opacity*.84);
  let incidence=min(1.,sqrt(.04+r.y*r.y+blur*blur));
  let fresnel=.0204+.9796*pow(1.-incidence,5.);
  return mix(sky,body,blocked*(1.-fresnel));
}`,[atmosphere])

/** Shared sky and filtered reflection. The water supplies its own
 * sun-glint BRDF so we exclude the resolved disc from its environment. */
export interface OceanSkyOptions {
  style?:SkyStyle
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
export function filteredOceanSky({style='storm',lighting,direction}:OceanSkyOptions={}){
  const live=bindLighting(lighting)
  if(!Object.hasOwn(weather,style))throw new RangeError('Unknown sky style')
  const texture=noiseVolume(),volume=texture3D(texture)
  const sun=live?.sun??uniform(new Vector3(...weather[style].sun).normalize())
  const sunColor=live?.key??uniform(new Color())
  const t=uniform(0),cfg=uniform(new Vector4(...weather[style].shape))
  const args={sun,key:sunColor,t,cfg,volume,smp:volume}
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
      if(!live?.sun)sun.value.fromArray(weather[style].sun).normalize()
      cfg.value.fromArray(weather[style].shape)
    }
    if(direction&&!live?.sun)sun.value.copy(direction).normalize()
    const y=sun.value.y
    const k=1/Math.hypot(y,.07)-1
    const brightness=Math.max(0,Math.min(1,1+12*y))*(style==='storm'?.155:1.11)
    if(!live?.key)sunColor.value.setRGB(brightness*Math.exp(-.033*k),brightness*Math.exp(-.167*k),brightness*Math.exp(-.39*k))
    t.value=seconds
  }
  update(0,style,direction)
  const sample=(ray:Node<'vec3'>,spread:Node<'float'>)=>reflected({ray,spread,...args}) as Node<'vec3'>
  const result={
    mesh:sky,sun,sunColor,
    get time(){return t.value},
    update(_renderer:WebGPURenderer,seconds:number,inputs:Pick<OceanSkyOptions,'style'|'direction'>={}){
      update(seconds,inputs.style,inputs.direction)
    },
    haze:(ray:Node<'vec3'>)=>hazeColor({ray,sun,key:sunColor,cfg}) as Node<'vec3'>,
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
