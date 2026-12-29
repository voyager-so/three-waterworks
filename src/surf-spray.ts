import {
  DoubleSide, Float32BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, StorageBufferAttribute,
  type Node, type Scene,
} from 'three/webgpu'
import { attribute, cameraPosition, instanceIndex, positionGeometry, storage, texture3D, uint, uniform, varying, vec3, wgslFn } from 'three/tsl'
import { flight, sprayCloud, sprayParticles } from './spray-cloud.js'
import { BREAKER_EXTENT, BREAKER_PERIOD, breakerClock, breakerEdge, strikePhase } from './breaker-profile.js'
import { segments, stride } from './breaker-shape.js'
import type { breakerChart } from './breaker-chart.js'
import { rebound } from './surf-whitewater.js'
import { strikeJets } from './surf-jets.js'
import { bindLighting, type WaterLightingOptions } from './lighting.js'
import { SUN } from './waves.js'

export type LipTable=ReturnType<typeof breakerChart>['lookup']
export const spitDrift={drag:1.86,wind:[21,-.22,.64],life:1.38} as const

// A stream has two independently capped halves. Their shared ring shrinks
// to a point before the tail retracts and the head continues in free fall.
function streams(count:number){
  const geometry=new InstancedBufferGeometry(),coords=[],indices=[]
  const sides=6
  for(let end=0;end<2;end++)for(let row=0;row<=5;row++)for(let i=0;i<sides;i++){
    const a=2*Math.PI*i/sides
    const p=coords.length/3,q=p+(i+1)%sides-i
    coords.push(end*2+row/5,Math.sin(a),Math.cos(a))
    if(row<5)indices.push(p,q,p+sides,q,q+sides,p+sides)
  }
  geometry.setIndex(indices)
  geometry.setAttribute('position',new Float32BufferAttribute(coords,3))
  geometry.instanceCount=count
  return geometry
}

const separate=wgslFn(`fn surfSeparate(q:vec3f,base:vec4f,kick:vec4f,shape:vec4f,tip:vec2f,cycle:f32,eye:vec3f)->vec4f{
  let age=fract(cycle+base.w)*${BREAKER_PERIOD}.;
  let t=age/shape.x;
  if(t>=1.75){return vec4f(base.xyz,0.);}
  let root=vec3f(base.x,tip.yx);
  let drop=base.xyz+age*(kick.xyz-vec3f(0.,4.905*age,0.));
  let axis=normalize(drop-root+vec3f(0.,-.0001,0.));
  let right=normalize(cross(axis,vec3f(1.,0.,0.)));
  let radial=q.y*right+q.z*cross(right,axis);
  let cut=smoothstep(1.,1.62,t);
  let head=q.x>=2.;
  let u=select(q.x,q.x-2.,head);
  let span=length(drop-root);
  let reach=min(.39*span,kick.w*1.76);
  let neck=span-reach;
  let along=select(u*neck*(1.-cut),span+mix(-reach,-kick.w,cut)*(1.-u)+u*kick.w,head);
  let tube=mix(1.65,.42,sqrt(u))*(1.-cut);
  let r=select(tube,.42+.28*sin(u*3.14),head);
  let seam=select(1.-u,u,head);
  let pinch=smoothstep(.57,1.,t)*(1.-smoothstep(0.,.64,seam));
  let width=r*(1.-pinch)*select(1.,sqrt(max(0.,1.-u*u)),head);
  let rise=smoothstep(0.,.32,t)*(1.-smoothstep(.78,1.43,t));
  let radius=kick.w*rise*smoothstep(.14,.62,distance(eye,drop));
  let bow=right*sin(3.14159*along/max(.001,span))*shape.y*radius*(1.-cut);
  let twist=sin(5.*u+shape.y*6.+3.*t);
  let p=root+axis*along+bow+radial*radius*width*(1.+.24*twist*q.z);

  return vec4f(p,clamp(.43+.23*radial.y+.15*t+.12*shape.y,0.,1.));
}`)

const launch=wgslFn(`fn surfFlight(start:vec4f,kick:vec4f,params:vec4f,cycle:f32,eye:vec3f)->mat3x3f{
  let age=fract(cycle+start.w)*${BREAKER_PERIOD}.;
  if(age>=params.y){return mat3x3f();}
  // The rebound is sampled as a continuous fan of water from the
  // same impact line. Strain opens its leading edge into narrow threads.
  if(params.z<0.){
    let u=age/params.y;
    let height=kick.y*age*(1.-u);
    let speed=kick.y*(1.-2.*u);
    let shear=.74*age*age;
    let point=start.xyz+vec3f(kick.x*age,height,kick.z*age-shear);
    let v=vec3f(kick.x,speed,kick.z-1.48*age);
    let range=distance(eye,point);
    let expand=smoothstep(.12,.72,u);
    let broken=smoothstep(.08,.43,u);
    let width=mix(.005,.00155,broken);
    let r=min(kick.w*(1.-.85*expand),range*select(width,.0019,params.w>0.));
    let fade=smoothstep(.0,.054,age)*(1.-smoothstep(.23,.79,u))*smoothstep(1.22,3.21,range);
    let wind=bitcast<f32>(pack2x16float(vec2f(1.63,-3.2)));
    return mat3x3f(point,v,vec3f(r,params.x*fade,wind));
  }
  let vent=params.w<0.;
  let mist=abs(params.w)>0.;
  let wind=select(vec3f(.58,.0,-.94),vec3f(1.92,.62,-2.52),mist);
  let drift=select(wind,vec3f(${spitDrift.wind.join(',')})+vec3f(0.,9.81/params.z,0.),vent);
  let fade=smoothstep(0.,min(.048,params.y*.14),age)*(1.-smoothstep(.42*params.y,params.y,age));
  var cloud=sprayFlight(start.xyz,kick.xyz,age,params.z,drift,kick.w*(1.+abs(params.w)*age),params.x*fade);
  cloud[2].y*=smoothstep(-.01,.13,cloud[0].y);
  let range=distance(eye,cloud[0]);
  cloud[2].y*=smoothstep(.57,1.94,range);
  if(!mist){cloud[2].x=min(cloud[2].x,range*.0026);}
  return cloud;
}`,[flight])

const vecs=(count:number)=>new InstancedBufferAttribute(new Float32Array(count*4),4)

// Birth tables use absolute release times. The head of each stream
// transfers its trajectory to the cloud at the instant the neck closes.
export function releases(high:boolean){
  const jets=strikeJets()
  const rows=high?7:4
  const rim=segments*rows,fringe=high?14:6,up=high?38:15
  const count=rim*fringe+segments*up+jets.length*(high?58:36)
  const birth=vecs(count),velocity=vecs(count),params=vecs(count)
  const root=vecs(rim),kick=vecs(rim),shape=vecs(rim)
  let seed=78539,i=0
  const rand=()=> (seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296
  const spread=()=>rand()-.5
  function emit(x:number,y:number,z:number,t:number,vx:number,vy:number,vz:number,r:number,tau:number,life:number,k:number,grow=0){
    birth.setXYZW(i,x,y,z,-t/BREAKER_PERIOD)
    velocity.setXYZW(i,vx,vy,vz,r)
    params.setXYZW(i++,tau,life,k,grow)
  }
  for(const jet of jets){
    const {x,y,z,vx,vy,vz,power}=jet
    const t=-jet.offset*BREAKER_PERIOD
    for(let j=0;j<28;j++){
      const speed=.39+.79*rand()
      const jitter=()=>2*spread()*(.18+.47*(1.2-speed))*power
      emit(x,y,z,t,vx*speed+jitter(),vy*speed+jitter(),vz*speed+jitter(),(.002+.006*rand()**2)*power,.61,.68,.62)
    }
  }
  if(high)for(const jet of jets){
    const {x,y,z,power}=jet,t=-jet.offset*BREAKER_PERIOD
    const limit=Math.sqrt(19.62*jet.height)*power
    for(let j=0;j<22;j++){
      const angle=Math.atan2(jet.vx,jet.vz)+.62*spread(),el=.79+.64*rand()
      const speed=limit*(.7+.29*rand()),v=speed*Math.cos(el)
      emit(x,y,z,t,v*Math.sin(angle),speed*Math.sin(el),v*Math.cos(angle),(.001+.004*rand()**2)*power,.87,.88,.91)
    }
  }
  for(const jet of jets){
    const {x,z,power}=jet,t=-jet.offset*BREAKER_PERIOD
    for(let j=0;j<8;j++){
      if(j===0||j===1){
        emit(x,0,z-.38,t,27+14*rand(),.58+jet.vy*.48,-1.94+1.34*rand(),(.057+.097*rand())*power,.0057,spitDrift.life,spitDrift.drag,-1.7)
      }else{
        emit(x,.13,z,t+.08*rand(),jet.vx,jet.vy+1.38*rand(),jet.vz,.072+.11*rand(),.018*power,1.26,3.6,1.4)
      }
    }
  }
  for(let col=0;col<segments;col++){
    const x=(2*col/segments-1)*BREAKER_EXTENT
    const impact=breakerEdge(x,0)
    const energy=Math.min(1.25,Math.sqrt(impact.impactEnergy/345))
    // Share launch time, apex and lean across adjacent columns.
    // The lower part stays joined while fast threads separate at the top.
    const fan=rebound(x,energy)
    for(let j=0;j<up;j++){
      const fine=j%2===0
      const u=.24+.76*(j+rand())/up
      const scatter=fine?1.48:.26+.49*u*u
      const {delay,life:span,apex,vx,vz}=fan(u)
      const dt=delay+.034*spread()
      const life=span+.039*scatter*spread()
      const y=apex*(1+.23*scatter*spread())
      const r=fine?.002+.004*rand():.026+.011*rand()-.016*u**4
      emit(x,.035,impact.impactZ+.22+.036*spread(),impact.impactTime+dt,
        vx+scatter*spread(),4*y/life,vz+scatter*spread(),
        r*energy,fine?1.06:.62,life,-1,fine?1:0)
    }
  }
  // Keep the lip sequence stable when the rebound budget changes.
  seed=high?4273686411:1877223307
  for(let col=0;col<segments;col++){
    const x=(2*col/segments-1)*BREAKER_EXTENT
    const strike=strikePhase(x)
    const energy=Math.min(1.25,Math.sqrt(breakerEdge(x,0).impactEnergy/345))
    for(let j=0;j<rows;j++){
      const index=col*rows+j
      const phase=.509+(strike-.512)*(j+rand())/rows
      const t=(phase-breakerClock(x,0))*BREAKER_PERIOD
      const edge=breakerEdge(x,t)
      const {y,z}=edge.position
      const dt=.068+.045*rand(),radius=edge.thickness*(.19+.37*rand()**2)*Math.min(1,(phase-.507)*26)
      const vx=.52*spread(),vy=edge.velocity.y-.21-.43*rand(),vz=edge.velocity.z+.16+.31*rand()
      root.setXYZW(index,x,y,z,-t/BREAKER_PERIOD)
      kick.setXYZW(index,vx,vy,vz,radius)
      shape.setXYZW(index,dt,spread()*1.6,col,phase)
      for(let k=0;k<fringe;k++){
        const f=k/fringe
        const a=f<.24?dt:dt*rand()
        const s=k===0?0:.76+3.21*f
        const r=radius*(.15+.33*rand()**3)
        if(k>=fringe-3&&k<fringe-1){
          emit(x,y,z,t,1.28*spread(),vy+.56*spread(),vz+.77*spread(),radius*(1.4+1.73*rand()),.13,.165,1.3,.34)
        }else if(k===fringe-1){
          emit(x,y,z,t,spread()*1.8,1.2+1.55*rand(),-.9-1.9*rand(),.043+.049*rand(),.011*energy,1.02,4.3,1.8)
        }else{
          emit(x+vx*a,y+a*(vy-4.905*a),z+vz*a,t+a,vx+s*spread(),vy-9.81*a+s*spread(),vz+s*spread(),
            r,1.13*(1.-.47*f),.29+.25*rand(),.83+2.1*f*f)
        }
      }
    }
  }
  return {birth,velocity,params,root,kick,shape}
}

export function surfSpray(scene:Scene,volume:ReturnType<typeof texture3D>,lighting?:WaterLightingOptions,high=true,table?:LipTable){
  const {birth,velocity,params,root,kick,shape}=releases(high)
  // Bound the whole cloud, including the last wind-borne drops. Leave a
  // small margin for the shader's float clock at the ends of a release.
  let first=Infinity,last=-Infinity
  for(let i=0;i<birth.count;i++){
    const t=-BREAKER_PERIOD*birth.getW(i)
    first=Math.min(first,t)
    last=Math.max(last,t+params.getY(i))
  }
  const cycle=uniform(0)
  const sample=launch({start:attribute('lipBirth','vec4'),kick:attribute('lipKick','vec4'),
    params:attribute('sprayParams','vec4'),cycle,eye:cameraPosition}) as Node<'mat3'>
  const pivot=attribute('lipBirth','vec4').xyz
  const particles=sprayParticles(birth.count,sample,volume,pivot,1/120)
  particles.name='Breaking spray'
  particles.geometry.setAttribute('lipBirth',birth)
  particles.geometry.setAttribute('lipKick',velocity)
  particles.geometry.setAttribute('sprayParams',params)
  const cloud=sprayCloud(scene,particles,high,lighting,vec3(...SUN.reef).normalize(),vec3(.55,.68,.78),true)
  // The full peel and its last drops fit inside (-period/2,period/2).
  // Sort once so only live tubes issue triangles, even on a direct seek.
  const order=Array.from({length:root.count},(_,i)=>i).sort((a,b)=>root.getW(b)-root.getW(a))
  const records=new StorageBufferAttribute(order.length*3,4)
  for(const [i,id] of order.entries()){
    records.copyAt(3*i,root,id)
    records.copyAt(3*i+1,kick,id)
    records.copyAt(3*i+2,shape,id)
  }
  const lookup=storage(records,'vec4').toReadOnly()
  const offset=uniform(0,'uint')
  const index=instanceIndex.add(offset).mul(uint(3))
  const geometry=streams(0)
  const base=lookup.element(index),form=lookup.element(index.add(uint(2)))
  const tip=table?table.element(uint(form.z).mul(uint(stride)).add(uint(10))).xy:base.zy
  const stream=separate({q:positionGeometry,base,kick:lookup.element(index.add(uint(1))),shape:form,tip,cycle,eye:cameraPosition}) as Node<'vec4'>
  const mat=new MeshBasicNodeMaterial({side:DoubleSide,transparent:true})
  mat.forceSinglePass=true
  mat.positionNode=stream.xyz
  const sun=bindLighting(lighting)?.key??vec3(1,.94,.81)
  const grain=texture3D(volume.value,varying(stream.xyz).mul(4.2).add(cycle))
  const tone=varying(stream.w).mul(.61).add(grain.g.mul(.63))
  mat.colorNode=vec3(.04,.26,.27).add(sun.mul(tone.pow(3).mul(.67)))
  mat.opacityNode=tone.mul(.53).add(.06)
  const rim=new Mesh(geometry,mat)
  rim.name='Separating lip'
  rim.frustumCulled=false
  rim.renderOrder=-989
  scene.add(rim)
  function upperBound(time:number){
    let lo=0,hi=order.length
    while(lo<hi){
      const m=(lo+hi)>>>1
      if(-BREAKER_PERIOD*records.getW(3*m)<=time)lo=m+1
      else hi=m
    }
    return lo
  }
  return {
    particles,mesh:cloud.mesh,rim,records,
    update(t:number,spray:boolean){
      cycle.value=t/BREAKER_PERIOD-Math.round(t/BREAKER_PERIOD)
      const time=cycle.value*BREAKER_PERIOD
      offset.value=upperBound(time-.21)
      geometry.instanceCount=upperBound(time)-offset.value
      rim.visible=geometry.instanceCount>0
      cloud.mesh.visible=spray&&time>=first-.00001&&time<=last+.00001
    },
    dispose(){
      rim.removeFromParent()
      records.dispose()
      geometry.dispose()
      mat.dispose()
      cloud.dispose()
    },
  }
}
