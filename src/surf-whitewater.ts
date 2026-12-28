import {bindLighting,lightSpray,type WaterLightingOptions} from './lighting.js'
import {
  DoubleSide, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshBasicNodeMaterial, PlaneGeometry, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraPosition, cameraWorldMatrix, positionGeometry, positionWorld,
  texture3D, uniform, varying, vec3, wgslFn,
} from 'three/tsl'
import { BREAKER_EXTENT, BREAKER_PERIOD, breakerClock, lipFromProfile, profileAtPhase, strikePhase } from './breaker-profile.js'
import { strikeJets } from './surf-jets.js'
import { swellWGSL } from './waves.js'
import { noiseVolume } from './noise-volume.js'

/** Anchor a family of turbulent pockets to a single local lip strike.
 * Store a cycle offset, so particles follow the peel without resetting the
 * entire beach when the simulation clock wraps. */
function pockets(){
  const plane=new PlaneGeometry()
  const geo=new InstancedBufferGeometry()
  geo.setIndex(plane.index)
  geo.setAttribute('position',plane.attributes.position)
  const jets=strikeJets(),bursts=jets.length*3+Math.ceil(jets.length/3),count=bursts+3450
  const origin=new InstancedBufferAttribute(new Float32Array(count*4),4)
  const launch=new InstancedBufferAttribute(new Float32Array(count*4),4)
  let seed=47893
  const rand=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
  let k=0
  // The broad wind veil only needs one plume for every three jets.
  const scales=[.44,.73,.93,.69],sizes=[.21,.14,.078,-.43]
  for(const [i,jet] of jets.entries()){
    const n=i%3===0?4:3
    for(let j=0;j<n;j++,k++){
      const scale=scales[j],size=sizes[j]
      origin.setXYZW(k,jet.x,jet.y,jet.z,jet.offset)
      launch.setXYZW(k,
        jet.vx*scale,jet.vy*scale,jet.vz*scale+.34*jet.power,
        size*jet.power*(.74+.51*rand()))
    }
  }
  // Ribbons detach before impact. Inherit their tangential velocity
  // from the local lip trajectory, then continue under gravity.
  for(let i=bursts;i<count;i++){
    const x=(rand()*2-1)*(BREAKER_EXTENT-1)
    const phase=.52+(strikePhase(x)-.52)*Math.sqrt(rand())
    const tip=lipFromProfile(profileAtPhase(x,phase),x)
    const next=lipFromProfile(profileAtPhase(x,phase+.001),x)
    const dt=BREAKER_PERIOD*.001
    const size=(.017+.057*rand()**3)*Math.min(1,tip.height*.69)
    origin.setXYZW(i,x,tip.y,tip.z,breakerClock(x,0)-phase)
    launch.setXYZW(i,(rand()-.5)*2.6,Math.min(-.05,(next.y-tip.y)/dt+.73*rand()),
      Math.max(.21,(next.z-tip.z)/dt)+.23+1.3*rand(),size)
  }
  geo.setAttribute('pocketOrigin',origin)
  geo.setAttribute('pocketLaunch',launch)
  geo.instanceCount=count
  return geo
}

const transport=wgslFn(`fn surfPocket(p:vec3f,a:vec4f,b:vec4f,cycle:f32,cam:mat4x4f)->vec4f{
  let age=fract(cycle+a.w)*${BREAKER_PERIOD}.;
  let wind=b.w<0.;
  let ribbon=b.y<0.;
  let life=select(select(1.08,1.34,wind),.55,ribbon);
  if(age>life){return vec4f(a.xyz,1.);}
  let drag=1.-exp(-age);
  let arc=vec3f(b.x*drag,b.y*age-4.905*age*age,b.z*drag);
  let drift=vec3f(b.x*drag+1.6*(age-drag),(.43+b.y*.68)*drag,b.z*.82*drag-.31*age);
  let center=a.xyz+select(arc,drift,wind);
  // Suppress extremely large fragments when the tracking camera passes
  // through the veil. Collapse spent pockets before rasterisation.
  let depth=dot(cam[3].xyz-center,cam[2].xyz);
  let available=saturate((depth-.42)/1.45)*(1.-.81*smoothstep(.57,1.,age/life));
  let growth=select(.42+.58*smoothstep(.0,.20,age),.69+.37*smoothstep(0.,.18,age),ribbon);
  let spread=abs(b.w)*(growth+select(.0,age*.35,wind))*available;
  let velocity=vec3f(b.x*(1.-drag),b.y-9.81*age,b.z*(1.-drag));
  let projected=vec2f(dot(velocity,cam[0].xyz),dot(velocity,cam[1].xyz));
  let axis=projected*inverseSqrt(.04+dot(projected,projected));
  let aspect=select(.53,1.,wind);
  let shear=.31+.47*fract(7.43*a.x+3.12*b.z);
  let tail=select(.56*shear+.106*min(length(projected),5.),.24,wind);
  let q=p.xy*aspect+axis*dot(axis,p.xy)*tail;
  let position=center+(cam[0].xyz*q.x+cam[1].xyz*q.y)*spread*2.;
  return vec4f(position,age/life);
}`)

// Integrate three short segments across a spherical chord of entrained
// air. Lookup coordinates rotate with the world, not the view. The shared
// octave volume gives a changing silhouette and a fine aerated rind.
const mist=wgslFn(`fn surfAir(
  q:vec2f,p:vec3f,cam:mat4x4f,phase:f32,a:vec4f,b:vec4f,
  volume:texture_3d<f32>,smp:sampler,sun:vec3f,tint:vec3f
)->vec4f{
  let radius=dot(q,q);
  if(radius>=1. || p.y<.0 || phase>=1.){return vec4f(0.);}
  let wind=b.w<0.;
  let base=cam[0].xyz*q.x+cam[1].xyz*q.y;
  let thickness=sqrt(1.-radius);
  let seed=a.xyz*vec3f(.461,.95,.68)+b.xyz*.53;
  let drift=vec3f(.23,-.32,.19)*phase;
  let fade=smoothstep(0.,.041,phase)*(1.-smoothstep(.35,1.,phase));
  let lift=fade*smoothstep(.012,.13,p.y);
  // Windblown vapour is optically thin; a single sample suffices.
  if(wind){
    let haze=textureSampleLevel(volume,smp,seed+base*.24+drift,0.);
    let veil=smoothstep(.19,.71,haze.r+.45*haze.g-.34*radius);
    return vec4f(vec3f(.99,1.22,1.26),lift*.154*veil*thickness);
  }
  var light=vec3f(0.);
  var through=1.;
  for(var i=0;i<3;i++){
    let slice=base+cam[2].xyz*thickness*(.68-.68*f32(i));
    let st=seed+slice*.18+drift+phase*.12*slice.yzx;
    let a0=textureSampleLevel(volume,smp,st,0.);
    let fine=textureSampleLevel(volume,smp,st*3.41+.14*a0.rga,0.);
    let voids=.56*a0.x+.27*a0.y+.17*fine.g;
    let torn=abs(fine.r-.49)+.37*abs(a0.b-.55);
    let density=smoothstep(.28,.58,voids+.46*torn-.25*radius-.04);
    let depth=thickness*density*.63;
    let exposed=saturate(.47+dot(slice,sun)+.81*(.56-a0.a));
    let bubble=.69+.54*fine.g+.25*(fine.b-.5);
    let color=mix(tint,vec3f(1.37,1.54,1.55),exposed)*bubble;
    light+=through*depth*color;
    through*=1.-depth;
  }
  let streak=textureSampleLevel(volume,smp,seed+base*.53+drift,0.).g;
  let cuts=smoothstep(.18,.68,streak+.12*(1.-radius));
  let alpha=(1.-through)*lift*select(.31+.69*cuts,.13+.64*cuts,b.y<0.);
  return vec4f(light/max(.001,1.-through),alpha);
}`)

function bore(){
  const columns=520
  const geo=new PlaneGeometry(BREAKER_EXTENT*2,2,columns,34)
  geo.deleteAttribute('normal')
  geo.deleteAttribute('uv')
  const p=geo.getAttribute('position')
  const motion=new Float32BufferAttribute(new Float32Array(p.count*3),3)
  for(let i=0;i<p.count;i++){
    const x=p.getX(i)
    const impactPhase=strikePhase(x)
    const tip=lipFromProfile(profileAtPhase(x,impactPhase),x)
    motion.setXYZ(i,tip.z,tip.height,breakerClock(x,0)-impactPhase)
  }
  // The pooled water responds to neighbouring tongues together. Smooth
  // the unwrapped impact time and position over a 1.2 m strip, keeping
  // the individual strike data for the small local ripples.
  const pool=new Float32BufferAttribute(new Float32Array(p.count*2),2)
  for(let i=0;i<p.count;i++){
    const col=i%(columns+1)
    let z=0,clock=0
    for(let j=-6;j<=6;j++){
      const k=i+Math.max(-col,Math.min(columns-col,j))
      const weight=(7-Math.abs(j))/49
      z+=weight*motion.getX(k)
      clock+=weight*motion.getZ(k)
    }
    pool.setXY(i,z,clock)
  }
  geo.setAttribute('poolStrike',pool)
  geo.setAttribute('borePhase',motion)
  return geo
}

// The bore continues shoreward as the spent lip rolls back into the face.
// Collapse into the swash behind its advancing front before the next set.
const roll=wgslFn(`fn surfRoll(q:vec3f,a:vec3f,pool:vec2f,cycle:f32,t:f32,volume:texture_3d<f32>,smp:sampler)->vec4f{
  // Keep signed age continuous through contact so neighboring columns
  // interpolate on the same strip. The seam falls during the hidden phase.
  let age=(fract(cycle+pool.y+.5)-.5)*${BREAKER_PERIOD}.;
  let x=q.x;
  let u=q.y;
  let life=2.35;
  if(age<-.28 || age>life){return vec4f(x,-.4,a.x,0.);}
  let strength=smoothstep(-.23,.04,age)*(1.-smoothstep(1.38,life,age))*saturate(a.y*.69);
  let st=vec3f(x*.24-age*.095,age*.38,u*.19-age*.22);
  let plume=textureSampleLevel(volume,smp,st,0.);
  let eddy=textureSampleLevel(volume,smp,st*2.03+.15*plume.rga,0.);
  let crest=u-.04+.17*(plume.r-.5)+.071*(eddy.g-.5);
  let build=smoothstep(-.22,.145,age);
  let height=.06+(.29+.58*build)*exp(-max(0.,age)*1.14);
  let width=.51+.39*build+.45*smoothstep(.2,1.45,age);
  let ridge=exp(-crest*crest*3.48);
  let z=mix(pool.x,a.x,.16)+.23+age*(1.-.13*age)+u*width
        +.18*(plume.a-.5)+.085*(eddy.r-.5)+.12*ridge;
  let rise=.54+.59*plume.r+.37*plume.g+.31*(eddy.r-.5)+.14*(eddy.b-.76);
  let p=vec2f(x,z);
  var swell=vec3f(0.);
  ${swellWGSL('reef')}
  let sea=swell.x*(1.-smoothstep(-3.,5.5,z));
  // The low skirt follows the analytic sea. The striking core also has
  // to reach the toe when the background sea is in a trough.
  let lift=max(.0,.092*a.y-sea)*(1.-smoothstep(.0,.49,age));
  let y=sea+.051+(height*rise+lift)*smoothstep(-.22,.067,age)*ridge-.054*pow(abs(u),4.);
  return vec4f(x,y-.18*(1.-strength),z,strength);
}`)

const churn=wgslFn(`fn surfChurn(
  p:vec3f,q:vec3f,eye:vec3f,age:f32,strength:f32,foam:f32,
  volume:texture_3d<f32>,smp:sampler,sun:vec3f,tint:vec3f
)->vec4f{
  let a=cross(dpdx(p),dpdy(p));
  let n=a*inverseSqrt(max(dot(a,a),1.e-20))*sign(dot(a,eye-p));
  // Advect bubble filaments over the forward face, then let them peel
  // away from the slowing roller as it runs out over the shallow shelf.
  let st=vec3f(q.x*.28-age*.115,p.y*.49+age*.29,q.y*.45-age*.46);
  let roll=textureSampleLevel(volume,smp,st,0.);
  let cell=textureSampleLevel(volume,smp,st*3.8+roll.rga*.17,0.);
  let grain=textureSampleLevel(volume,smp,st*13.4+roll.rgb*.27,0.);
  let bubbles=roll.r*.44+cell.g*.32+grain.g*.24;
  let voids=smoothstep(.56,.81,bubbles+.39*cell.b-.28);
  let slope=saturate(.74-q.y*.39+roll.r-.49);
  let shadow=saturate(.14+.46*slope+sun.y*n.y+.76*(roll.a-.49)+.17*cell.r+sun.x*n.x+sun.z*n.z);
  // Optical depth through the crest above a pocket, toward the sun.
  let cap=textureSampleLevel(volume,smp,st+sun*.46,0.);
  let cover=saturate(.72-1.04*p.y+.93*(cap.r-.5)+.56*(roll.g-.5));
  let body=mix(vec3f(.064,.207,.225),vec3f(1.11,1.29,1.24),shadow*exp(-1.7*cover));
  let froth=smoothstep(.41,.66,bubbles+.36*(grain.r-.5)+.27*(cell.a-.5));
  let air=body*(.26+.48*bubbles+.21*grain.b+.68*froth);
  let color=mix(air,tint,.88*voids);
  let ridge=1.-smoothstep(.37,.98,abs(q.y)+.34*(cell.r-.51)+.17*(grain.g-.5));
  let alpha=saturate(foam*strength*ridge*(.95+.39*bubbles-.65*voids));
  return vec4f(color,alpha);
}`)

export function createWhitewater(scene:Scene,lighting?:WaterLightingOptions){
  const texture=noiseVolume(),volume=texture3D(texture)
  const live=bindLighting(lighting)
  const sample={volume,smp:volume}
  const cycle=uniform(0),foam=uniform(1),t=uniform(0)
  const birth=attribute('pocketOrigin','vec4'),kick=attribute('pocketLaunch','vec4')
  const state=transport({p:positionGeometry,a:birth,b:kick,cycle,cam:cameraWorldMatrix}) as Node<'vec4'>
  const vapor=mist({q:varying(positionGeometry.xy.mul(2)),p:positionWorld,cam:cameraWorldMatrix,
    sun:live?.sun?.mul(.52)??vec3(-.23,.47,0),tint:live?.scatter??vec3(.106,.33,.37),
    phase:varying(state.w),a:varying(birth),b:varying(kick),...sample}) as Node<'vec4'>
  const air=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  air.positionNode=state.xyz
  air.colorNode=vapor.rgb
  air.opacityNode=vapor.a
  const plume=new Mesh(pockets(),air)
  plume.name='Entrained air'
  plume.frustumCulled=false
  plume.renderOrder=5

  const data=attribute('borePhase','vec3')
  const pool=attribute('poolStrike','vec2')
  const position=roll({q:positionGeometry,a:data,pool,cycle,t,...sample}) as Node<'vec4'>
  const color=churn({p:positionWorld,q:varying(positionGeometry),eye:cameraPosition,
    sun:live?.sun?.mul(.2)??vec3(-.09,.18,0),tint:live?.scatter??vec3(.046,.27,.29),
    age:varying(cycle.add(pool.y).add(.5).fract().sub(.5).mul(BREAKER_PERIOD)),strength:varying(position.w),foam,...sample}) as Node<'vec4'>
  const white=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide})
  white.forceSinglePass=true
  white.positionNode=position.xyz
  white.colorNode=color.xyz
  white.opacityNode=color.w
  const roller=new Mesh(bore(),white)
  roller.name='Breaking foam roller'
  roller.frustumCulled=false
  roller.renderOrder=4
  lightSpray(air,lighting)
  lightSpray(white,lighting)
  scene.add(plume,roller)
  return {
    volume,
    update(phase:number,spray:boolean,amount:number,swellTime:number){
      t.value=swellTime
      cycle.value=phase
      foam.value=amount
      plume.visible=spray
      roller.visible=amount>0
    },
    dispose(){
      for(const mesh of [plume,roller]){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
      texture.dispose()
    },
  }
}
