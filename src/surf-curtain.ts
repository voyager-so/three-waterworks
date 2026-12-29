import {DoubleSide,Float32BufferAttribute,Mesh,MeshBasicNodeMaterial,PlaneGeometry,type Node} from 'three/webgpu'
import {attribute,cameraPosition,positionGeometry,positionWorld,uniform,varying,wgslFn,vec3} from 'three/tsl'
import {BREAKER_EXTENT,BREAKER_PERIOD,breakerClock,lipFromProfile,profileAtPhase,strikePhase} from './breaker-profile.js'
import {bindLighting,type WaterLightingOptions} from './lighting.js'
import type {createWhitewater} from './surf-whitewater.js'
import {SUN} from './waves.js'

// A row is an emission time, not a height. Adjacent rows separate under
// gravity. Integrate their initial conditions analytically during a seek.
function sheet(){
  const columns=BREAKER_EXTENT*2*36,rows=52
  const geo=new PlaneGeometry(BREAKER_EXTENT*2,1,columns,rows)
  geo.deleteAttribute('normal')
  geo.deleteAttribute('uv')
  const p=geo.getAttribute('position')
  const launch=new Float32BufferAttribute(new Float32Array(p.count*4),4)
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),v=.5-p.getY(i)
    const phase=.475+v*(strikePhase(x)-.475)
    const lip=lipFromProfile(profileAtPhase(x,phase),x)
    const prev=lipFromProfile(profileAtPhase(x,phase-.004),x)
    const rate=1/(.004*BREAKER_PERIOD)
    p.setXYZ(i,x,lip.y,lip.z)
    launch.setXYZW(i,breakerClock(x,0)-phase,v,
      Math.max(-3.7,Math.min(0,(lip.y-prev.y)*rate)),Math.max(.59,Math.min(3.9,(lip.z-prev.z)*rate)))
  }
  geo.setAttribute('shed',launch)
  return geo
}

const fall=wgslFn(`fn surfFall(p:vec3f,e:vec4f,cycle:f32,volume:texture_3d<f32>,smp:sampler)->vec3f{
  let elapsed=cycle+e.x;
  let age=(fract(elapsed+.5)-.5)*${BREAKER_PERIOD}.;
  // The fragment computes signed age from the unwrapped emission
  // clock. Interpolating wrapped ages would create a second birth.
  if(age<-.07 || age>.65){return p;}
  let id=vec3f(.54*p.x,e.y*1.24,floor(cycle+e.x+.5)*.37);
  let fold=textureSampleLevel(volume,smp,id,0.).rg-.5;
  let rib=textureSampleLevel(volume,smp,id*2.34+fold.x*.14,0.).rg-.5;
  let pulse=.76*fold.x+.45*rib.y;
  let spread=vec3f(.35*fold.y+.29*rib.x,e.z-1.25-2.6*pulse-4.905*age,e.w+.42+.87*fold.y+.72*rib.y);
  return p+age*spread;
}`)

const film=wgslFn(`fn surfFilm(p:vec3f,eye:vec3f,source:vec3f,age:f32,emission:vec2f,
  sun:vec3f,key:vec3f,foam:f32,cycle:f32,volume:texture_3d<f32>,smp:sampler)->vec4f{
  let area=cross(dpdx(p),dpdy(p));
  let n=area*inverseSqrt(max(1.e-16,dot(area,area)));
  if(age<-.016 || age>.56 || p.y<0.){return vec4f(0.);}
  let release=emission.y;
  let id=vec3f(.54*source.x,release*1.24,floor(cycle+emission.x+.5)*.37);
  let fold=textureSampleLevel(volume,smp,id,0.).rg-.5;
  let rib=textureSampleLevel(volume,smp,id*2.34+fold.x*.14,0.);
  let tuft=textureSampleLevel(volume,smp,id*vec3f(8.,4.,5.)+rib.gra*.16,0.);
  let dust=textureSampleLevel(volume,smp,id*vec3f(23.,16.,13.)+.19*tuft.rgb,0.);
  // Holes grow along low-mass streaks. A compact rim stays bright even
  // as the web between the individual streams becomes transparent.
  let band=textureSampleLevel(volume,smp,id*vec3f(.29,.47,.91),0.).g-.5;
  let thread=.047-abs(dust.g-.52);
  let vein=textureSampleLevel(volume,smp,id*vec3f(13.,.76,1.)+fold.x*.091,0.).r-.5;
  let mass=.071+.73*band+.092*smoothstep(.0,.041,thread)+.37*fold.x+.28*(rib.g-.5)
    +.22*(tuft.g-.5)+.22*(dust.r-.5)+.49*vein-age;
  let holes=smoothstep(-.073,.064,mass);
  let edge=1.-smoothstep(.0,.027,abs(mass));
  let v=normalize(eye-p);
  let fresnel=pow(1.-abs(dot(n,v)),3.);
  let glow=pow(saturate(dot(-v,sun)),6.);
  let air=saturate(foam*(.18+.42*tuft.r+.57*(dust.g-.5)+.61*vein));
  let light=vec3f(.24,.46,.49)+key*(.14+.23*glow+.34*abs(dot(n,sun)));
  let color=mix(vec3f(.026,.33,.267),light,air)+key*(.21*edge+.19*fresnel+.39*max(0.,dust.b-.63));
  let attach=smoothstep(-.016,.032,age)*smoothstep(-.36,.12,band+.36*fold.y)*smoothstep(0.,.27,release)*smoothstep(0.,.17,p.y);
  return vec4f(color,holes*attach*(.16+.41*air+.22*fresnel));
}`)

export function curtain(volume:ReturnType<typeof createWhitewater>['volume'],lighting?:WaterLightingOptions){
  const live=bindLighting(lighting),cycle=uniform(0),foam=uniform(1)
  const samples={cycle,volume,smp:volume}
  const e=attribute('shed','vec4')
  const state=fall({p:positionGeometry,e,...samples}) as Node<'vec3'>
  const tint=film({p:positionWorld,eye:cameraPosition,source:varying(positionGeometry),
    emission:varying(e.xy),age:varying(e.x).add(cycle).add(.5).fract().sub(.5).mul(BREAKER_PERIOD),foam,sun:live?.sun??vec3(...SUN.reef).normalize(),
    key:live?.key??vec3(1,.88,.63),...samples}) as Node<'vec4'>
  const mat=new MeshBasicNodeMaterial({side:DoubleSide,transparent:true,depthWrite:false})
  mat.forceSinglePass=true
  mat.positionNode=state
  mat.colorNode=tint.rgb
  mat.opacityNode=tint.w
  const mesh=new Mesh(sheet(),mat)
  mesh.frustumCulled=false
  mesh.name='Falling sheet'
  mesh.renderOrder=3
  return {mesh,cycle,foam}
}
