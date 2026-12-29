import {type WebGPURenderer,InstancedBufferAttribute,Vector2,Vector4,type Node,type Scene} from 'three/webgpu'
import {attribute,float,texture,texture3D,uniform,vec3,wgslFn} from 'three/tsl'
import {sprayCloud,sprayParticles} from '../spray-cloud.js'
import { noiseVolume } from '../noise-volume.js'
import { localDisturbance } from '../spectral/local.js'
import type { createBluewater } from '../spectral/bluewater.js'
import type { InteractionField } from '../interaction.js'

type Sea=ReturnType<typeof createBluewater>
export interface RotorSprayOptions {
  interaction:InteractionField
  quality?:'low'|'medium'|'high'|'ultra'
  /** Wind speed in m/s and azimuth in radians from +X toward +Z. */
  windSpeed?:number
  direction?:number
}

const flow=wgslFn(`fn rotorParcel(
  r:vec4f,s:vec4f,t:f32,ring:vec4f,drive:vec4f,wind:vec2f,kind:f32
)->vec4f{
  let jet=kind>1.5;
  let theta=r.x*6.283185;
  let radial=vec2f(cos(theta),sin(theta));
  let side=vec2f(-radial.y,radial.x);
  let speed=drive.z;
  let power=smoothstep(4.,23.,speed);
  let lift=power*(1.76+2.85*s.y);
  let life=select(1.26+1.04*s.x,max(.2,2.*lift/9.81),jet);
  let phase=fract(t/life+r.y);
  let age=phase*life;
  let birth=t-age;
  let chug=.55*sin(3.*theta+1.42*birth)+.26*sin(7.*theta-2.65*birth)+.19*cos(13.*theta+3.31*birth);
  let gust=sin(11.*theta-.86*birth+4.*s.w+.4*chug);
  // Match sampleDownwash's rotating three-lobed wall jet and pressure
  // pulse at the instant each parcel left the surface.
  let lobes=cos(3.*(theta-.62*birth));
  let luff=2.*radial.x*radial.y;
  let front=ring.z+ring.w*(.32*lobes+.18*luff+1.22*(r.z-.5));
  let pulse=sin(1.36*front-5.44*birth+lobes+.6*luff);
  let gustGain=.92+.18*pulse+.09*lobes;
  let pickup=ring.xy-drive.xy*age+radial*front;
  let alignment=dot(radial,wind)/max(1.,length(wind));
  let reach=speed*gustGain*(.35+.21*s.z+.08*chug);
  let roll=phase*(3.8+2.1*r.w)+.31*gust;
  let turn=(1.-cos(roll))*smoothstep(0.,.32,phase);
  let air=1.-exp(-1.64*age);
  var outward=reach*air/1.64+.68*power*sin(roll)*air;
  var height=power*(.37+.81*s.y+.32*chug)*turn+age*(.35+.52*r.z);
  var curl=.14*speed*air+.84*gust*turn;
  var fade=smoothstep(.0,.093,phase)*(1.-smoothstep(.51,1.,phase));
  var strength=power*gustGain*(.73+.32*chug+.13*alignment)*(.69+.38*s.z);
  if(jet){
    height=age*(lift-4.905*age);
    outward=reach*(1.-exp(-1.93*age))/1.93;
    curl=(.16*speed+1.83*(s.x-.5))*age;
    strength*=1.27;
  }else{
    strength*=.127;
    height+=.12+.29*gust;
  }
  let carry=wind*(age-air/1.64)*select(.64,.24,jet);
  let p=pickup+radial*outward+side*curl+carry;
  return vec4f(p.x,height,p.y,strength*fade*drive.w);
}`)

const place=wgslFn(`fn rotorSprite(
  p:vec4f,r:vec4f,s:vec4f,t:f32,drive:vec4f,wind:vec2f,
  kind:f32,sea:f32
)->mat3x3f{
  let jet=kind>1.5;
  let lift=smoothstep(4.,23.,drive.z)*(1.76+2.85*s.y);
  let life=select(1.26+1.04*s.x,max(.2,2.*lift/9.81),jet);
  let age=life*fract(t/life+r.y);
  let radial=vec2f(cos(6.283185*r.x),sin(6.283185*r.x));
  let flow=radial*drive.z*.5*exp(-age*1.64)+vec2f(-radial.y,radial.x)*2.25+wind*.42;
  let velocity=vec3f(flow.x,select(1.3+cos(age*4.),lift-9.81*age,jet),flow.y);
  let radius=select((.17+.22*s.w)*(.5+.61*age),.002+.014*pow(s.w,4.),jet);
  let mass=p.w*smoothstep(0.,.24,p.y)*select(.038,.53,jet);
  return mat3x3f(vec3f(p.x,p.y+sea,p.z),velocity,vec3f(radius,mass,0.));
}`)

function seeds(count:number,salt:number,azimuth=false){
  const out=new InstancedBufferAttribute(new Float32Array(count*4),4)
  let state=salt
  const random=()=> (state=Math.imul(state,1664525)+1013904223>>>0)/4294967296
  for(let i=0;i<count;i++)out.setXYZW(i,azimuth?(i+random())/count:random(),random(),random(),random())
  return out
}

/** GPU spray for a single rotor. Update after stepping the interaction
 * field and evolving the ocean. All inputs are borrowed. */
export function createRotorSpray(scene:Scene,sea:Sea,{interaction:pool,...options}:RotorSprayOptions){
  const {windSpeed=7,direction=Math.PI/2-.8}=options
  if(!Number.isFinite(windSpeed)||windSpeed<0||!Number.isFinite(direction))throw RangeError('Invalid rotor wind')
  const wind=uniform(new Vector2(Math.cos(direction)*windSpeed,Math.sin(direction)*windSpeed))
  const ring=uniform(new Vector4()),drive=uniform(new Vector4()),t=uniform(0)
  const noise=noiseVolume(),volume=texture3D(noise)
  function layer(type:number,count:number,name:string){
    const r=attribute('rotorSource','vec4'),s=attribute('rotorFlow','vec4')
    const args={r,s,t,ring,drive,wind,kind:float(type)}
    const p=flow(args) as Node<'vec4'>
    const sample=(i:number,xz:Node<'vec2'>)=>{
      const {shape,length,size}=sea.waves.bands[i]
      return texture(shape,xz.div(length).add(.5/size)).level(float(0))
    }
    const at=p.xz.sub(sample(0,p.xz).xz)
    const elevation=sample(0,at).y.add(sample(1,at).y).add(localDisturbance(pool,p.xz).x)
    const sampleFlight=place({r,s,t,drive,wind,kind:args.kind,p,sea:elevation}) as Node<'mat3'>
    const mesh=sprayParticles(count,sampleFlight,volume,vec3(ring.x,0,ring.y))
    mesh.geometry.setAttribute('rotorSource',seeds(count,1729+type,true))
    mesh.geometry.setAttribute('rotorFlow',seeds(count,891+type))
    mesh.name=name
    return mesh
  }
  const high=options.quality!=='medium'&&options.quality!=='low'
  const particles=[layer(1,high?24576:8192,'Rotor mist'),layer(2,high?131072:32768,'Rotor spray')]
  const cloud=sprayCloud(scene,particles[0],high,undefined,sea.sky.sun,vec3(.36,.43,.51),true)
  particles[0].parent!.add(particles[1])
  const layers=[cloud.mesh]
  cloud.mesh.visible=false
  let disposed=false
  return {
    mesh:layers[0],objects:layers,particles,
    get time(){return t.value},
    update(_renderer:WebGPURenderer,seconds:number,{enabled=true}:{enabled?:boolean}={}){
      if(disposed)throw Error('Rotor spray disposed')
      if(!Number.isFinite(seconds))throw RangeError('Invalid rotor time')
      const f=pool.downwash
      const visible=!!f&&enabled&&f.intensity>0&&f.airSpeed>4
      for(const mesh of layers)mesh.visible=visible
      t.value=seconds
      if(!f||!visible)return
      ring.value.set(f.x,f.z,f.radius,f.width)
      drive.value.set(f.vx,f.vz,f.airSpeed,Math.min(1,f.intensity))
    },
    dispose(){
      if(disposed)return
      disposed=true
      cloud.dispose()
      for(const mesh of particles.slice(1)){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
      noise.dispose()
    },
  }
}
