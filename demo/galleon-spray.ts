import {DataTexture,FloatType,InstancedBufferAttribute,RGBAFormat,Vector3,type Node,type Scene} from 'three/webgpu'
import {attribute,texture,uniform,vec3,wgslFn} from 'three/tsl'
import {sprayField} from './spray-field'
import type {createBluewater} from '../src'
import type {createGalleonMotion} from './galleon-motion'

// Reconstruct a continuous, fractional birth pose from the two adjacent
// physics samples. The fourth lane of each column stores contact data.
const fly=wgslFn(`fn airborne(s:vec4f,r:vec4f,t:f32,history:texture_2d<f32>)->mat3x3f{
  let cycle=2.7;
  let age=fract(t/cycle+s.x)*cycle;
  let tick=(t-age)*30.;
  let j=i32(floor(tick));
  let a=(j%96+96)%96;
  let b=(a+1)%96;
  var pose:array<vec4f,4>;
  for(var i=0;i<4;i++){
    pose[i]=mix(textureLoad(history,vec2i(i,a),0),textureLoad(history,vec2i(i,b),0),fract(tick));
  }
  let impact=pose[0].w;
  let green=pose[2].w;
  let h=pose[1].w;
  let side=select(-1.,1.,s.y>.5);
  let mist=r.x<.105;
  let stream=r.x>.91;
  let peel=r.x>.72&&!stream;
  let aft=peel&&r.x>.845;
  let keel=peel&&r.x<.815;
  let lane=fract(2.*s.y);
  let row=floor(lane*5.);
  let forward=select(13.92-select(5.6,8.4,peel)*lane*lane,14.86-10.7*lane,keel);
  let z=select(select(forward,-15.4+3.9*lane,aft),5.3-row*1.54-.28*sin(row*7.)+.18*s.z,stream);
  let beam=select(1.14+min(3.19,.88*(13.92-z)),.72+1.98*lane,aft);
  let width=select(select(beam,.22+.13*s.z,keel),4.32-.009*(z-2.)*(z-2.),stream);
  // The straight keel ends at station 12 and rises into the stem.
  let bottom=-3.45+max(0.,z-12.)*1.58;
  let lip=select(select(select(0.,-.49-r.z*.52,peel),bottom,keel),2.12+.09*r.z,stream);
  var p=pose[3].xyz+pose[0].xyz*side*width+pose[2].xyz*z+pose[1].xyz*lip;
  let water=1.-smoothstep(.18,2.7,p.y-h);
  // Opposite ends can be more than a wave height apart in pitch.
  let drainState=mix(textureLoad(history,vec2i(4,a),0),textureLoad(history,vec2i(4,b),0),fract(tick));
  let freeboard=select(pose[3].w,drainState.x,aft);
  let exit=smoothstep(.23,1.94,freeboard)*select(1.-smoothstep(3.5,6.4,freeboard),drainState.y,keel);
  let foam=smoothstep(-.5,1.7,-pose[3].w);
  let thrust=(.38+1.33*impact+.39*foam)*(.97+.09*sin(tick*.25+lane*9.+side));
  let life=select(1.31+impact*1.7,1.13,stream||peel);
  // A narrow, fast sheet with a heavier foot. Its launch angle falls
  // toward the shoulders. Adjacent parcels share the same gust.
  let crest=sin(lane*19.+.12*tick)+.43*sin(37.*lane-tick*.32);
  let fray=sin(86.*lane+.18*tick+side)*sin(41.*lane-.33*tick)+.54*sin(137.*lane+side+.27*tick);
  let rim=.91*crest+.54*fray;
  let packet=1.-smoothstep(.57,.74,r.x);
  let lateral=2.6+5.8*s.z+2.1*lane+rim;
  let pressure=mix(3.4+10.3*r.z,6.7+3.9*(1.-s.z)+1.69*(r.z-.5),packet);
  let rise=pressure*(1.-.53*lane)+rim;
  let arc=vec3f(side*lateral*thrust,rise*thrust,1.55+3.7*r.w);
  let drain=vec3f(side*(.46+r.z*1.18+green),.17-r.y,5.4+.5*(s.w-.5));
  let runoff=vec3f(side*(.17+r.y),-2.1*r.z,4.6+.68*r.w);
  let lift=mix(drainState.w*30.,drainState.z,z/13.);
  let ribbon=vec3f(side*(.42+.35*crest+.35*s.w+.32*fray),.64*lift-1.65-1.23*r.z+.54*fray,4.81+.55*r.w);
  let v=select(select(arc,select(runoff,ribbon,keel),peel),drain,stream);
  p.y=select(h-.18+.42*s.w,p.y,stream||peel);
  // A sheet fragments into mist. Its smaller droplets accelerate
  // towards the apparent wind more rapidly than the heavy spray.
  let drag=select(.12+.53*r.y,.47+1.52*s.w,mist);
  let path=(1.-exp(-drag*age))/drag;
  let wind=vec3f(6.,0.,12.);
  p+=v*path+wind*(age-path)-vec3f(0.,4.905*age*age*select(.92,.43,mist),0.);
  let pulse=.5+.5*sin(tick*.22+row*13.72+side*2.);
  let source=select(water*(.7+.28*crest),exit*(.79+green)*(.65+.35*sin(lane*53.+side)),peel);
  let alpha=select(source,(.037+green*.51)*(.03+pulse*pulse),stream)*smoothstep(0.,.064,age)*(1.-smoothstep(.51*life,life,age));
  let bulk=packet*(1.-smoothstep(.18,1.03,age));
  let radius=select(.003+(.014+.016*bulk)*pow(s.w,3.),(.13+age*.32)*(.56+.81*r.y),mist);
  let drift=wind+(v-wind)*exp(-drag*age)-vec3f(0.,9.81*age*select(.92,.43,mist),0.);
  // As the veil spreads, dilute it over its increasing projected area.
  // The short, heavy drops retain their contrast against the planking.
  let veil=.009/(1.+2.46*age);
  let mass=alpha*select(select(.39,.85,peel||stream),veil,mist);
  return mat3x3f(p,drift,vec3f(radius,mass,bitcast<f32>(pack2x16float(wind.xz))));
}`)

export function shipSpray(scene:Scene,sea:ReturnType<typeof createBluewater>,motion:ReturnType<typeof createGalleonMotion>,high:boolean){
  const history=new DataTexture(motion.history,5,96,RGBAFormat,FloatType)
  const time=uniform(0)
  const count=high?196608:32768
  const field=sprayField(scene,sea.sky.sun,vec3(.28,.32,.34).add(sea.sky.sunColor.mul(.16)),high)
  const launch=attribute('launch','vec4')
  const sample=fly(attribute('parcel','vec4'),launch,time,texture(history)) as Node<'mat3'>
  // Split near and far water at the moving stem, including heave and pitch.
  const pivot=uniform(new Vector3())
  const source=field.add(count,sample,pivot,undefined,launch.x.lessThan(.105))
  let seed=83
  for(const name of ['parcel','launch']){
    const data=new Float32Array(count*4)
    for(let i=0;i<data.length;i++)data[i]=(seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
    source.geometry.setAttribute(name,new InstancedBufferAttribute(data,4))
  }
  return {
    update(enabled:boolean){
      pivot.value.set(0,0,12).applyMatrix4(motion.root.matrixWorld)
      source.visible=enabled
      field.update()
      time.value=motion.time
      history.needsUpdate=true
    },
    dispose(){
      field.dispose()
      history.dispose()
    },
  }
}
