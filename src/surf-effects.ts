import {SUN,swellWGSL} from './waves.js'
import {frothTexture} from './spectral/froth.js'
import {bindLighting,lightDroplets,lightSpray,type WaterLightingOptions} from './lighting.js'
import { curtain } from './surf-curtain.js'
import { strikeJets } from './surf-jets.js'
import { createWhitewater } from './surf-whitewater.js'
import {
  DynamicDrawUsage, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshBasicNodeMaterial, PlaneGeometry, type Node, type Scene,
} from 'three/webgpu'
import { attribute, cameraPosition, cameraWorldMatrix, positionGeometry, positionWorld, texture, uniform, uv, varying, vec3, wgslFn } from 'three/tsl'
import { BREAKER_EXTENT, BREAKER_PERIOD, breakerClock, breakerLip, lipFromProfile, profileAtPhase, strikePhase } from './breaker-profile.js'
import { swashFront } from './swash.js'

/**
 * Replayable births distributed over a single wave cycle. Sample the same
 * overturning lip as the mesh at emission time, not at display time. All
 * subsequent motion runs on the GPU without a per-frame upload or readback.
 */
function plumes(high:boolean){
  const jets=strikeJets(),count=high?62000+jets.length*22:32000
  const birth=new InstancedBufferAttribute(new Float32Array(count*4),4)
  const kick=new InstancedBufferAttribute(new Float32Array(count*4),4)
  let seed=78539
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  let i=0
  for(const jet of jets){
    for(let j=0;j<28;j++,i++){
      // A narrow fast axis with a skirt of fragments toward its foot.
      const scale=.39+.79*rand()
      const width=.18+.47*(1.2-scale)
      const jitter=()=>width*(2*rand()-1)*jet.power
      const size=(.004+.021*rand()**3)*jet.power
      birth.setXYZW(i,jet.x,jet.y,jet.z,jet.offset)
      kick.setXYZW(i,jet.vx*scale+jitter(),jet.vy*scale+jitter(),jet.vz*scale+jitter(),size)
    }
  }
  // Redirect a small, faster fraction of each jet over the edge of
  // the aerated roller. Limit the speed by the available fall height.
  if(high)for(const jet of jets){
    const lip=breakerLip(jet.x,-jet.offset*BREAKER_PERIOD)
    const limit=Math.sqrt(19.62*lip.height)*jet.power
    const azimuth=Math.atan2(jet.vx,jet.vz)
    for(let j=0;j<22;j++,i++){
      const angle=azimuth+.62*(rand()-.5),elevation=.79+.64*rand()
      const speed=limit*(.7+.29*rand()),horizontal=speed*Math.cos(elevation)
      birth.setXYZW(i,jet.x,jet.y,jet.z,jet.offset)
      kick.setXYZW(i,horizontal*Math.sin(angle),speed*Math.sin(elevation),
        horizontal*Math.cos(angle),(.001+.005*rand()**2)*jet.power)
    }
  }
  // Rain leaves in narrow packets. Fans lose coherence with distance.
  let axis=0,release=0,drift=0
  for(;i<count;i++){
    if(i%11===1||!axis){
      axis=(2*rand()-1)*(BREAKER_EXTENT-1)
      release=.46+rand()*(strikePhase(axis)-.46)
      drift=rand()-.32
    }
    const x=axis+.075*(rand()-.5)
    const mist=rand()<.012
    const phase=release+.012*(rand()-.5)
    const lip=lipFromProfile(profileAtPhase(x,phase),x)
    const power=Math.min(1,lip.height*.57)
    const size=mist ? -(.19+.34*rand()) : .002+.011*rand()**4
    // Drops inherit downward momentum as the tongue accelerates. Airborne
    // mist leaves more slowly and is carried up the back by the breeze.
    const past=lipFromProfile(profileAtPhase(x,phase-.002),x)
    const fall=mist?0:Math.min(0,(lip.y-past.y)/(.002*BREAKER_PERIOD))
    birth.setXYZW(i,x,lip.y,lip.z,breakerClock(x,0)-phase)
    kick.setXYZW(i,drift+.54*(rand()-.5),fall-power*(.1+rand()*1.52),power*(1.8+rand()*1.58),size*power)
  }
  const geo=new InstancedBufferGeometry()
  const plane=new PlaneGeometry()
  geo.setIndex(plane.index)
  geo.setAttribute('position',plane.attributes.position)
  geo.setAttribute('uv',plane.attributes.uv)
  geo.setAttribute('lipBirth',birth)
  geo.setAttribute('lipKick',kick)
  geo.instanceCount=count
  const mat=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const cycle=uniform(0)
  const lift=wgslFn(`fn curlPlume(p: vec3f, start: vec4f, v: vec4f, cycle: f32, cam: mat4x4f) -> vec4f {
    let age=fract(cycle+start.w)*${BREAKER_PERIOD}.0;
    let mist=v.w<0.;
    let life=select(1.22,1.7,mist);
    if (age>life) { return vec4f(start.xyz,0.); }
    let drag=1.-exp(-age);
    let arc=start.xyz+vec3f(v.x*drag,age*(v.y-4.905*age),v.z*drag);
    let wind=start.xyz+vec3f((v.x+1.4)*age,drag*(v.y*.48+.24),v.z*drag*.44-age*.69);
    let center=select(arc,wind,mist);
    let depth=dot(cam[3].xyz-center,cam[2].xyz);
    let ease=smoothstep(0.,.035,age)*(1.-smoothstep(.3,life,age))*smoothstep(.08,.84,depth);
    if(center.y<-.03 || ease==0.) { return vec4f(center,0.); }
    // Limit angular diameter as the barrel camera crosses a jet.
    let size=select(min(v.w,depth*select(.00147,.00255,v.y>0.)),-v.w*(1.+age*1.32),mist)*ease;
    let alpha=ease*select(select(.43,.79,v.y>0.),.011,mist)*smoothstep(-.03,.12,center.y);
    // Stretch falling droplets along their projected trajectory.
    let axis=vec3f(v.x*exp(-age),v.y-9.81*age,v.z*exp(-age));
    let projected=vec2f(dot(axis,cam[0].xyz),dot(axis,cam[1].xyz));
    let dir=projected/max(.001,length(projected));
    let q=p.xy+dir*dot(dir,p.xy)*select(min(length(projected)*.68,4.8),0.,mist);
    let billboard=cam[0].xyz*q.x+cam[1].xyz*q.y;
    return vec4f(center+billboard*size,alpha);
  }`)
  const state=lift({p:positionGeometry,start:attribute('lipBirth','vec4'),
    v:attribute('lipKick','vec4'),cycle,cam:cameraWorldMatrix}) as Node<'vec4'>
  mat.positionNode=state.xyz
  mat.opacityNode=varying(state.w).mul(uv().sub(.5).length().mul(2).oneMinus().max(0).pow(.91))
  mat.color.setRGB(.81,.99,1.04)
  const mesh=new Mesh(geo,mat)
  mesh.name='Windblown crest spray'
  mesh.frustumCulled=false
  mesh.renderOrder=6
  return {mesh,cycle}
}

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
  let opacity=mix(.21+.25*ridge,.98,mass);
  let limits=smoothstep(2.96,4.9,z)*(1.-smoothstep(20.,26.,abs(p.x)));
  // Foam stranded between sets traces broken patches around mean sea level.
  // Fade it under the next incoming sheet rather than drawing an even stripe.
  let coast=z-6.+.17*wave+.18*sin(1.9*p.x+angle)+.08*shear;
  let residual=exp(-coast*coast*2.4)*smoothstep(-.36,.81,shear*.59+thread*.31+.48*fine);
  let tail=clamp(foam*residual*.77,0.,1.)*(1.-edge);
  let coverage=edge*opacity+tail;
  let color=mix(mix(water,froth,mass),froth,tail/max(.0001,coverage));
  return vec4f(color,limits*coverage);
}`)

function sheet(volume:ReturnType<typeof createWhitewater>['volume'],lighting?:WaterLightingOptions){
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
  const angle=uniform(0),foam=uniform(1)
  const mat=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const wash=washShader({p:positionWorld,motion:attribute('washMotion','vec2'),angle,foam,tint:bindLighting(lighting)?.scatter??vec3(.06,.52,.52),volume,smp:volume}) as Node<'vec4'>
  mat.colorNode=wash.xyz
  mat.opacityNode=wash.w
  const mesh=new Mesh(geo,mat)
  mesh.name='Swash and backwash'
  mesh.renderOrder=5
  let last=NaN
  return {
    mesh,
    update(t:number,amount:number){
      if(last===t && foam.value===amount)return
      last=t
      angle.value=t*(2*Math.PI/BREAKER_PERIOD)
      foam.value=amount
      for(let i=0;i<=nx;i++){
        const x=p.getX(i)
        const front=swashFront(x,t), velocity=(front-swashFront(x,t-.05))*20
        run.setXY(i,front,velocity)
      }
      for(let row=1;row<=nz;row++)run.array.copyWithin(2*row*(nx+1),0,2*(nx+1))
      run.needsUpdate=true
    },
  }
}

// The roller and the fine trailing foam advect at different speeds. The
// latter follows the background swell and keeps drifting between sets.
function residue(lighting?:WaterLightingOptions){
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
    let a=z-.88*age+.63*swell.x+.27*curl.g;
    let wake=smoothstep(.0,.24,age)*(1.-smoothstep(4.6,7.97,age))*
      smoothstep(-2.8,-.63,z-.12*age+.45*swell.y)*(1.-smoothstep(.31,1.21,a));
    let fresh=wake*exp(-.39*age);
    let lace=.16-abs(swirl.g-.5+.34*(tuft.r-.5));
    let rim=.07-abs(tuft.g-.5+.28*(grain.g-.5));
    let pores=.5-grain.b+.59*grain.a+.48*(.5-speck.b+.82*speck.a);
    let pattern=.68*swell.x+.55*curl.y+.45*(swirl.r-.5)+.33*(tuft.r-.5)+.27*(grain.g-.5)
      +.23*pores+1.21*lace+.75*rim;
    let fleck=smoothstep(.37,.67,pattern+.59*fresh+.19*wake);
    let patches=smoothstep(-4.7,.33,z+.46*swell.x)*(1.-smoothstep(4.5,6.05,p.z));
    let margin=1.-smoothstep(18.,25.,abs(p.x));
    let air=amount*margin*patches;
    let glaze=saturate(.26*air*(fresh+.24*wake));
    let foam=saturate(air*fleck*(.71+.32*wake));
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
  const bubbles=frothTexture(),map=texture(bubbles)
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  material.positionNode=place({p:positionGeometry.xz,t}) as Node<'vec3'>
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
export function createSurfEffects(scene:Scene,lighting?:WaterLightingOptions,high=true){
  const plume=plumes(high), whitewater=createWhitewater(scene,lighting,high), sheetLayer=sheet(whitewater.volume,lighting)
  const film=high?curtain(whitewater.volume,lighting):undefined
  const trail=high?residue(lighting):undefined
  if(trail)scene.add(trail.mesh)
  if(film)scene.add(film.mesh)
  lightDroplets(plume.mesh.material,lighting,vec3(...SUN.reef).normalize())
  lightSpray(sheetLayer.mesh.material,lighting)
  scene.add(plume.mesh,sheetLayer.mesh)
  return {
    update(t:number,spray=true,foam=1,swellTime=t){
      plume.mesh.visible=spray
      const cycle=t/BREAKER_PERIOD
      plume.cycle.value=cycle-Math.floor(cycle)
      if(film){film.cycle.value=cycle;film.foam.value=foam;film.mesh.visible=spray}
      trail?.update(t,foam,swellTime)
      sheetLayer.update(t,foam)
      whitewater.update(cycle,spray,foam,swellTime)
    },
    dispose(){
      whitewater.dispose()
      trail?.bubbles.dispose()
      for(const mesh of [plume.mesh,sheetLayer.mesh,film?.mesh,trail?.mesh]){
        if(!mesh)continue
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
