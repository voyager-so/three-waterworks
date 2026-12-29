import {DataTexture, DoubleSide, FloatType, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshBasicNodeMaterial, PlaneGeometry, RGBAFormat, type Node, type Scene} from 'three/webgpu'
import {attribute, cameraPosition, cameraWorldMatrix, float, positionGeometry, positionWorld, texture, uniform, uv, varying, vec2, vec3, vec4, wgslFn} from 'three/tsl'
import type {createBluewater} from '../src'
import {frothTexture} from '../src/spectral/froth'
import type {createGalleonMotion} from './galleon-motion'

// Reconstruct a continuous, fractional birth pose from the two adjacent
// physics samples. The fourth lane of each column stores contact data.
const fly=wgslFn(`fn airborne(s:vec4f,r:vec4f,t:f32,corner:vec2f,view:mat4x4f,history:texture_2d<f32>,travel:f32)->vec4f{
  let cycle=2.7;
  let skin=travel>=0.;
  let age=select(fract(t/cycle+s.x)*cycle,travel,skin);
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
  if(skin){
    let drive=smoothstep(.39,1.04,thrust);
    return vec4f(p,select(water*drive,exit,keel));
  }
  let pulse=.5+.5*sin(tick*.22+row*13.72+side*2.);
  let source=select(water*(.7+.28*crest),exit*(.79+green)*(.65+.35*sin(lane*53.+side)),peel);
  let alpha=select(source,(.037+green*.51)*(.03+pulse*pulse),stream)*smoothstep(0.,.064,age)*(1.-smoothstep(.51*life,life,age));
  let bulk=packet*(1.-smoothstep(.18,1.03,age));
  let scale=select(select(.019+(.063+.099*bulk)*pow(s.w,2.),.019+.053*r.y,stream||peel),.21+age*.93,mist);
  // Shutter length is proportional to motion on the image plane.
  // Parcels passing the lens spread out of focus instead of painting
  // the screen with the same hard silhouette as a distant jet.
  let distanceToEye=length(view[3].xyz-p);
  let focus=smoothstep(.42,4.7,distanceToEye);
  let spread=mix(.86,.67+.27*r.y,focus)*(.62+.38*smoothstep(4.,15.,distanceToEye));
  let span=select(scale*(.96-.22*age)*spread*(.55+.71*r.w*r.w),scale,mist);
  let drift=wind+(v-wind)*exp(-drag*age)-vec3f(0.,9.81*age,5.4);
  let speed=vec2f(dot(view[0].xyz,drift),dot(view[1].xyz,drift));
  let axis=normalize(speed+.0001);
  let shutter=length(speed)*(.011+.014*s.z);
  let y=select(span*(1.29+.86*s.z)+shutter,.069+.37*age+shutter,stream||peel);
  let quad=(axis*corner.y*y+vec2f(axis.y,-axis.x)*corner.x*span)*smoothstep(0.,.01,alpha);
  let center=p+view[0].xyz*quad.x+view[1].xyz*quad.y;
  return vec4f(center,alpha*focus*select(select(.59,.77,keel),.021,mist));
}`)
const speck=wgslFn(`fn droplet(st:vec2f,r:vec4f,dist:f32,f:texture_2d<f32>,smp:sampler)->f32{
  let q=st-.5;
  let d=length(vec2f(q.x+.17*q.y*q.y*sin(r.y*23.),q.y));
  let curl=textureSample(f,smp,r.zw+st*.26).xy;
  let detail=textureSample(f,smp,r.yw+st*.85).xy;
  let broken=smoothstep(.14,.69,1.-d*2.17+.94*(curl.x-.54)+.46*(detail.y-.5));
  let blur=.29+.49*smoothstep(23.,85.,dist)+.63*(1.-smoothstep(1.,8.,dist));
  let core=exp(-11.*d*d)*(1.-smoothstep(.34,.5,d));
  let wet=mix(broken*(.28+curl.y),core*(.67+.96*detail.y),saturate(blur));
  let trace=exp(-32.*q.x*q.x)*(1.-smoothstep(.13,.5,abs(q.y)));
  let drop=mix(trace*.78,wet,smoothstep(2.,13.,dist));
  return select(drop,broken*max(0.,1.-2.*d)*(.19+1.68*detail.x*detail.x),r.x<.105);
}`)

// The gale lip's torn film, transported along the same trajectories as
// the droplets. Each row follows a launch time, not the current stem.
// Stretch opens windows in the sheet and leaves filaments at the rim.
const tear=wgslFn(`fn stemFilm(st:vec2f,p:vec3f,eye:vec3f,t:f32,side:f32,keel:f32,key:vec3f,
    map:texture_2d<f32>,smp:sampler)->vec4f{
  let age=st.x*1.23;
  let flow=vec2f(st.y*(3.5+6.*keel)+side*1.7,(age-t)*(3.1-1.47*keel));
  let folds=textureSample(map,smp,flow*vec2f(.67,.44)).rg-.5;
  let film=textureSample(map,smp,flow*vec2f(2.8,.89)+.23*folds);
  let pores=textureSample(map,smp,flow*vec2f(8.4,4.6)+.28*film.rg);
  let area=cross(dpdx(p),dpdy(p));
  let n=area*inverseSqrt(max(1.e-14,dot(area,area)));
  let edge=abs(st.y-.46);
  let mass=.52*folds.x+.56*film.g+.34*pores.r+.21*pores.a;
  let thin=smoothstep(.06,1.,st.x);
  let opacity=smoothstep(.19,.54,mass-.73*thin-.38*edge-.14*keel);
  let air=smoothstep(.24,.74,mass+.36*thin+.09*keel);
  let through=vec3f(.042,.22,.239)*(1.35-.78*abs(dot(normalize(eye-p),n)));
  let white=(vec3f(.47,.56,.61)+key*(.73+.55*abs(n.y)))*(.42+.46*pores.g+.23*film.a);
  let taper=smoothstep(.0,.12,st.y)*(1.-smoothstep(.7,1.,st.y))*(1.-smoothstep(.67,1.,st.x));
  return vec4f(mix(through,white,air),taper*opacity*(.42+.36*air));
}`)

export function shipSpray(scene:Scene,sea:ReturnType<typeof createBluewater>,motion:ReturnType<typeof createGalleonMotion>,high:boolean){
  const history=new DataTexture(motion.history,5,96,RGBAFormat,FloatType)
  const map=frothTexture(),noise=texture(map)
  const time=uniform(0)
  const count=high?98000:9000
  const geo=new InstancedBufferGeometry(),quad=new PlaneGeometry()
  geo.setIndex(quad.index)
  geo.setAttribute('position',quad.attributes.position)
  geo.setAttribute('uv',quad.attributes.uv)
  geo.instanceCount=count
  let seed=83
  for(const name of ['parcel','launch']){
    const data=Float32Array.from({length:count*4},()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
    geo.setAttribute(name,new InstancedBufferAttribute(data,4))
  }
  const s=attribute('parcel','vec4'),r=attribute('launch','vec4')
  const flight=fly(s,r,time,positionGeometry.xy,cameraWorldMatrix,texture(history),float(-1)) as Node<'vec4'>
  const mat=new MeshBasicNodeMaterial({side:DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true})
  mat.positionNode=flight.xyz
  mat.opacityNode=varying(flight.w).mul(speck(uv(),varying(r),positionWorld.sub(cameraPosition).length(),noise,noise) as Node<'float'>)
  mat.colorNode=vec3(.48,.59,.68).add(sea.sky.sunColor.mul(1.34))
  const mesh=new Mesh(geo,mat)
  mesh.name='Bow spray'
  mesh.frustumCulled=false
  const sheets=(high?[-1,1,-2,2]:[]).map(index=>{
    const side=Math.sign(index),keel=Math.abs(index)===2
    const launch=vec4(0,uv().y.mul(.499).add(side>0?.5:0),.41,.56)
    const at=fly(launch,vec4(keel?.78:.42,.46,.58,.53),time,vec2(0),cameraWorldMatrix,texture(history),uv().x.mul(1.23)) as Node<'vec4'>
    const film=tear(uv(),positionWorld,cameraPosition,time,float(side),float(Number(keel)),sea.sky.sunColor,noise,noise) as Node<'vec4'>
    const material=new MeshBasicNodeMaterial({side:DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true})
    material.positionNode=at.xyz
    material.colorNode=film.rgb
    material.opacityNode=film.w.mul(varying(at.w))
    const sheet=new Mesh(new PlaneGeometry(1,1,74,96),material)
    sheet.frustumCulled=false
    sheet.name=keel?'Keel runoff':'Stem sheet'
    sheet.renderOrder=3
    return sheet
  })
  mesh.renderOrder=4
  scene.add(mesh,...sheets)
  return {
    update(enabled:boolean){
      for(const sheet of sheets)sheet.visible=enabled
      mesh.visible=enabled
      time.value=motion.time
      history.needsUpdate=true
    },
    dispose(){
      for(const sheet of sheets){
        sheet.removeFromParent()
        sheet.material.dispose()
        sheet.geometry.dispose()
      }
      mesh.removeFromParent()
      geo.dispose()
      quad.dispose()
      mat.dispose()
      map.dispose()
      history.dispose()
    },
  }
}
