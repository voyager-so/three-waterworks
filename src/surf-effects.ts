import {SUN,swellWGSL} from './waves.js'
import {frothTexture} from './spectral/froth.js'
import {bindLighting,lightSpray,type WaterLightingOptions} from './lighting.js'
import type { SurfPool } from './surf-pool.js'
import { surfSpray, type LipTable } from './surf-spray.js'
import { createWhitewater } from './surf-whitewater.js'
import {
  DynamicDrawUsage, Float32BufferAttribute,
  Mesh, MeshBasicNodeMaterial, PlaneGeometry, type Node, type Scene,
} from 'three/webgpu'
import { attribute, cameraPosition, positionGeometry, positionWorld, texture, uniform, vec3, wgslFn } from 'three/tsl'
import { BREAKER_EXTENT, BREAKER_PERIOD, breakerClock, lipFromProfile, profileAtPhase, strikePhase } from './breaker-profile.js'
import { swashColumn } from './swash.js'

const washShader=wgslFn(`fn surfWash(p: vec3f, motion: vec2f, angle: f32, foam: f32, tint:vec3f,
  volume:texture_3d<f32>,smp:sampler) -> vec4f {
  // Move the thin leading foam ridge with the bore. Behind it the advected
  // lace breaks apart as the water drains, revealing the sand beneath.
  let z=p.z;
  let front=motion.x;
  let direction=motion.y;
  let q=vec2f(p.x,z-front*.68);
  // Use the roller's volume. A closed path through the third axis
  // keeps stranded foam continuous across the cycle seam during seeks.
  let st=vec3f(q*vec2f(.24,.17),.19*sin(angle))+.07*cos(angle);
  let drift=textureSampleLevel(volume,smp,st,0.);
  let fold=textureSampleLevel(volume,smp,st*2.4+drift.rga*.23,0.);
  let grain=textureSampleLevel(volume,smp,st*7.8+fold.rga*.17,0.);
  let wave=3.*(drift.r-.5);
  let rim=front-z+.15*wave+.22*(fold.g-.5)+.065*(grain.r-.5);
  let dist=max(0.,rim);
  let width=length(fwidth(p.xz));
  let edge=smoothstep(-width-.016,width+.024,rim);
  let advance=smoothstep(-1.,1.,direction);
  let shear=3.*(fold.r-.5);
  let thread=3.*(fold.g-.5);
  let lace=abs(shear+.5*thread+.37*wave);
  let fine=(1.-smoothstep(.009,.056,width))*3.*(grain.g-.5);
  let ridge=exp(-dist*(2.8-advance*1.35));
  let air=exp(-dist*.6)*(.4+advance*.53);
  let bubbles=smoothstep(.29,.58,ridge*.69+air*.79-.38*lace+.38*fine+.26*wave);
  let mass=clamp(foam*(bubbles*.85+air*.17+.39*ridge),0.,1.);
  let water=mix(tint,vec3f(.53,.89,.94),saturate(.5+.34*thread+.16*shear));
  let froth=vec3f(1.05,1.18,1.15)*(.94+.19*fine-.12*lace);
  let opacity=mix(.08+.25*ridge,.98,mass);
  let limits=smoothstep(3.98,5.97,z)*(1.-smoothstep(20.,26.,abs(p.x)));
  // Foam stranded between sets traces broken patches around mean sea level.
  // Fade it under the next incoming sheet rather than drawing an even stripe.
  let coast=z-6.+.17*wave+.18*sin(1.9*p.x+angle)+.08*shear;
  let residual=exp(-coast*coast*2.4)*smoothstep(-.36,.81,shear*.59+thread*.31+.48*fine);
  let tail=clamp(foam*residual*.77,0.,1.)*(1.-edge);
  let coverage=edge*opacity+tail;
  let color=mix(mix(water,froth,mass),froth,tail/max(.0001,coverage));
  return vec4f(color,limits*coverage);
}`)

function sheet(volume:ReturnType<typeof createWhitewater>['volume'],lighting?:WaterLightingOptions,pool?:SurfPool){
  const nx=360,nz=44
  const geo=new PlaneGeometry(2*BREAKER_EXTENT,7.45,nx,nz).rotateX(-Math.PI/2).translate(0,0,6.525)
  const p=geo.attributes.position
  const run=new Float32BufferAttribute(new Float32Array(p.count*2),2)
  run.setUsage(DynamicDrawUsage)
  geo.setAttribute('washMotion',run)
  for(let i=0;i<p.count;i++){
    const sand=.16*(p.getZ(i)-6)
    // Rounded transition from mean sea level to the sloping beach.
    p.setY(i,.5*(sand+Math.hypot(sand,.102))+.019)
  }
  const angle=uniform(0),foam=uniform(1),ocean=uniform(0)
  const mat=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  // Fade onto the beach after following the actual swell and rebound.
  // A level plane cuts a sharp crescent wherever the pool rises through it.
  const lift=wgslFn(`fn surfSwash(p:vec2f,t:f32)->f32{
    var swell=vec3f(0.);
    ${swellWGSL('reef')}
    return swell.x*(1.-smoothstep(-3.,5.5,p.y));
  }`)
  const offset=lift({p:positionGeometry.xz,t:ocean}) as Node<'float'>
  mat.positionNode=positionGeometry.add(vec3(0,pool?offset.add(pool.offset(positionGeometry.xz)):offset,0))
  const wash=washShader({p:positionWorld,motion:attribute('washMotion','vec2'),angle,foam,tint:bindLighting(lighting)?.scatter??vec3(.06,.52,.52),volume,smp:volume}) as Node<'vec4'>
  mat.colorNode=wash.xyz
  mat.opacityNode=wash.w
  const mesh=new Mesh(geo,mat)
  mesh.name='Swash and backwash'
  mesh.renderOrder=5
  const columns=Array.from({length:nx+1},(_,i)=>swashColumn(p.getX(i)))
  let last=NaN
  return {
    mesh,
    update(t:number,amount:number,swellTime:number){
      ocean.value=swellTime
      if(last===t && foam.value===amount)return
      last=t
      angle.value=t*(2*Math.PI/BREAKER_PERIOD)
      foam.value=amount
      for(let i=0;i<=nx;i++){
        const front=columns[i](t), velocity=(front-columns[i](t-.05))*20
        run.setXY(i,front,velocity)
      }
      for(let row=1;row<=nz;row++)run.array.copyWithin(2*row*(nx+1),0,2*(nx+1))
      run.needsUpdate=true
    },
  }
}

// The roller and the fine trailing foam advect at different speeds. The
// latter follows the background swell and keeps drifting between sets.
function residue(lighting?:WaterLightingOptions,pool?:SurfPool,bubbles=frothTexture()){
  const geometry=new PlaneGeometry(2*BREAKER_EXTENT,12,288,72).rotateX(-Math.PI/2).translate(0,0,.4)
  const points=geometry.getAttribute('position')
  const arrival=new Float32BufferAttribute(new Float32Array(points.count*2),2)
  for(let i=0;i<points.count;i++){
    const x=points.getX(i),phase=strikePhase(x)
    const tip=lipFromProfile(profileAtPhase(x,phase),x)
    arrival.setXY(i,breakerClock(x,0)-phase,tip.z)
  }
  geometry.setAttribute('arrival',arrival)
  const t=uniform(0),clock=uniform(0),strength=uniform(1)
  const place=wgslFn(`fn surfFloat(p:vec2f,t:f32)->vec3f{
    var swell=vec3f(0.);
    ${swellWGSL('reef')}
    return vec3f(p.x,.013+swell.x*(1.-smoothstep(-3.,5.5,p.y)),p.y);
  }`)
  const lace=wgslFn(`fn surfResidue(p:vec3f,eye:vec3f,sun:vec3f,arrival:vec2f,t:f32,amount:f32,map:texture_2d<f32>,smp:sampler)->vec4f{
    let local=t/${BREAKER_PERIOD}.+arrival.x;
    let age=fract(local)*${BREAKER_PERIOD}.;
    let z=p.z-arrival.y;
    let xz=p.xz-vec2f(.073,.111)*t;
    let swell=textureSample(map,smp,xz*vec2f(.058,.103)).rg-.5;
    let curl=textureSample(map,smp,xz*vec2f(.161,.208)+.09*swell+.008*t).rg-.5;
    let labels=(xz+.44*swell+.23*curl)*vec2f(1.33,.65);
    let swirl=textureSample(map,smp,labels*vec2f(.23,.46));
    let tuft=textureSample(map,smp,labels*.89+.092*swirl.rg);
    let grain=textureSample(map,smp,labels*3.24+.043*tuft.rg);
    let speck=textureSample(map,smp,labels*9.73+.064*grain.rg);
    // A perforated raft behind the strike, stretching into filaments as
    // the air escapes. Keep a smaller fraction from the previous wave.
    let a=z-1.09*age+.71*swell.x+.27*curl.g;
    let wake=smoothstep(.0,.24,age)*(1.-smoothstep(4.6,7.97,age))*
      smoothstep(-2.8,-.63,z-.12*age+.45*swell.y)*(1.-smoothstep(.31,1.21,a));
    let fresh=wake*exp(-.39*age);
    let lace=.16-abs(swirl.g-.5+.34*(tuft.r-.5));
    let rim=.07-abs(tuft.g-.5+.28*(grain.g-.5));
    let pores=.5-grain.b+.59*grain.a+.48*(.5-speck.b+.82*speck.a);
    let pattern=.68*swell.x+.55*curl.y+.45*(swirl.r-.5)+.33*(tuft.r-.5)+.27*(grain.g-.5)
      +.23*pores+1.21*lace+.75*rim;
    let fleck=smoothstep(.37,.67,pattern+.69*fresh+.26*wake);
    let patches=smoothstep(-4.7,.33,z+.46*swell.x)*(1.-smoothstep(4.5,6.05,p.z));
    let margin=1.-smoothstep(18.,25.,abs(p.x));
    let air=amount*margin*patches;
    let glaze=saturate(.26*air*(fresh+.24*wake));
    let foam=saturate(air*fleck*(.71+.47*wake));
    let color=mix(vec3f(.036,.26,.23),vec3f(.72,.94,1.01),foam/(.001+foam+glaze));
    let tone=.61+.57*grain.r+.46*pores+.38*rim;
    // Trace the low sun back to the advancing wall. The local peel
    // shifts the intercept along X. Filter penumbra by the short waves.
    let phase=fract(local+.652);
    let height=2.25*smoothstep(.03,.53,phase)*(1.-smoothstep(.61,.75,phase));
    let reach=(p.z+7.-12.*phase)/max(.21,-sun.z-.0975*sun.x);
    let shade=smoothstep(-.39,.74,height-reach*sun.y+.39*curl.r)*smoothstep(0.,.84,reach)*smoothstep(.04,.31,-sun.z);
    let d=distance(eye,p);
    let shadow=.55*shade*margin*patches*(1.-smoothstep(9.,22.,d))*smoothstep(.04,.45,height);
    let shadowColor=vec3f(.009,.082,.092)*(.52+grain.r);
    let coverage=saturate(foam+glaze);
    let alpha=coverage+shadow*(1.-coverage);
    let lit=mix(shadowColor,color*tone*(1.-.43*shade),coverage/max(.001,alpha));
    return vec4f(lit,alpha);
  }`)
  const map=texture(bubbles)
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const pos=place({p:positionGeometry.xz,t}) as Node<'vec3'>
  material.positionNode=pool?pos.add(vec3(0,pool.offset(pos.xz),0)):pos
  const color=lace({p:positionWorld,eye:cameraPosition,sun:bindLighting(lighting)?.sun??vec3(...SUN.reef).normalize(),
    arrival:attribute('arrival','vec2'),t:clock,amount:strength,map,smp:map}) as Node<'vec4'>
  material.colorNode=color.rgb
  material.opacityNode=color.a
  lightSpray(material,lighting)
  const mesh=new Mesh(geometry,material)
  mesh.frustumCulled=false
  mesh.name='Trailing foam'
  // The shelf darkens below the translucent toe. Blend it between
  // the ocean (-1000) and the breaker (-990) to avoid a depth seam.
  mesh.renderOrder=-995
  return {
    mesh,bubbles,
    update(time:number,foam:number,swellTime:number){
      t.value=swellTime
      clock.value=time
      strength.value=foam
      mesh.visible=foam>0
    },
  }
}

/** Visual surf overlay for a beach sloping up at 0.16*(z-6) metres. */
export function createSurfEffects(scene:Scene,lighting?:WaterLightingOptions,high=true,pool?:SurfPool,
    wave?:{lookup:LipTable;map:ReturnType<typeof frothTexture>}){
  const whitewater=createWhitewater(scene,lighting,high,pool)
  const air=surfSpray(scene,whitewater.volume,lighting,high,wave?.lookup)
  const sheetLayer=sheet(whitewater.volume,lighting,pool)
  const trail=high?residue(lighting,pool,wave?.map):undefined
  if(trail)scene.add(trail.mesh)
  lightSpray(sheetLayer.mesh.material,lighting)
  scene.add(sheetLayer.mesh)
  return {
    air,
    update(t:number,spray=true,foam=1,swellTime=t){
      air.update(t,spray)
      trail?.update(t,foam,swellTime)
      sheetLayer.update(t,foam,swellTime)
      whitewater.update(t/BREAKER_PERIOD,foam,swellTime)
    },
    dispose(){
      air.dispose()
      whitewater.dispose()
      if(!wave)trail?.bubbles.dispose()
      for(const mesh of [sheetLayer.mesh,trail?.mesh]){
        if(!mesh)continue
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
