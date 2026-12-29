import {sprayField} from './spray-field'
import {flight} from '../src/spray-cloud'
import {
  DataTexture, DoubleSide, FloatType, RGBAFormat, InstancedBufferAttribute, Matrix4, Mesh,
  MeshBasicNodeMaterial, PlaneGeometry, Vector3, Vector4, type Node, type Object3D, type Scene,
} from 'three/webgpu'
import {
  Fn, If, attribute, float, positionWorld, texture, uniform,
  uv, varying, vec2, vec3, vec4, wgsl, wgslFn,
} from 'three/tsl'
import { bowRate, bowRows, createBowHistory, type BowPose } from './bow-history'
import type { InteractionField } from '../src/interaction'
import type {plating} from './plating'
import { bowContact } from './bow-contact'
import type { createWaveBands } from '../src/spectral/bands'
import type { createOceanSky } from '../src/spectral/sky'


type Bands = ReturnType<typeof createWaveBands>
type Sky = Pick<ReturnType<typeof createOceanSky>, 'sunColor'|'sun'>

// Stations along the cutter's chine. The keel rakes up rapidly near the
// stem, so the contact line recedes toward the shoulders as the bow lifts.
const keel = wgsl(`
fn chine(z:f32)->f32 {
  return max(.04,1.96-.009*z*z-.0046*pow(max(z,0.),3.));
}
fn forefoot(z:f32)->f32 {
  return -.83+.038*pow(max(z-1.5,0.),2.)+.72*max(0.,z-5.8);
}
fn engaged(z:f32,immersion:f32)->f32{
  let k=forefoot(z);
  return smoothstep(k-.28,k+.22,immersion)*(1.-smoothstep(1.1,2.,immersion));
}
`)

const breaker = wgslFn(`fn cutterFrame(q:vec2f,side:f32,hull:mat4x4f,t:f32,poses:texture_2d<f32>)->vec4f{
  let z=6.65-14.8*q.y;
  let lane=.22+3.43*pow(q.y,.83);
  let widthOffset=q.x*(.73+lane)-.49;
  let bow=chine(z)+widthOffset+.037*sin(3.1*z+3.6*t+side*q.x*4.);
  // The root rides on the chine. Farther out, carry the water from
  // its launch pose with only a fraction of the boat's forward speed.
  let age=.39*q.x*q.x;
  let row=age*${bowRate}.;
  let j=i32(row);
  let i=vec2i(0,j);
  let a=fract(row);
  let start=mix(textureLoad(poses,i,0),textureLoad(poses,i+vec2i(0,1),0),a);
  let port=mix(textureLoad(poses,vec2i(1,j),0),textureLoad(poses,vec2i(1,j+1),0),a);
  let fore=mix(textureLoad(poses,vec2i(2,j),0),textureLoad(poses,vec2i(2,j+1),0),a);
  let motion=mix(textureLoad(poses,vec2i(3,j),0),textureLoad(poses,vec2i(3,j+1),0),a);
  let released=start.xyz+side*bow*port.xyz+z*fore.xyz;
  let root=hull*vec4f(side*bow,0.,z,1.);
  return vec4f(released.x+.34*age*motion.x,root.y,released.z+.34*age*motion.y,z);
}`,[keel])

const lace = wgsl(`
fn bowHash(p:vec2f)->f32{
  var q=fract(p.xyx*vec3f(.103,.111,.127));
  q+=dot(q,q.yzx+28.17);
  return fract((q.x+q.y)*q.z);
}
fn bowNoise(p:vec2f)->f32{
  let i=floor(p);
  let u=fract(p);
  let f=u*u*(3.-2.*u);
  return mix(mix(bowHash(i),bowHash(i+vec2f(1.,0.)),f.x),
             mix(bowHash(i+vec2f(0.,1.)),bowHash(i+1.),f.x),f.y);
}
`)

// Carry the same warped crest through the vertex rise and the foam.
// Along-track phase follows actual travel rather than a fixed throttle.
const rollField=wgsl(`
fn bowCurrent(q:vec2f,travel:f32,bank:f32,t:f32)->vec3f{
  let flow=vec2f(q.x*(1.54+1.68*q.y)-.62*t,14.8*q.y-.59*travel+bank*11.);
  let sweep=bowNoise(flow*vec2f(1.27,.89))-.5;
  let bend=bowNoise(flow.yx*vec2f(1.98,1.63)+sweep*.64+8.2)-.5;
  let crest=.38+.27*q.y+.15*sweep+.08*bend;
  return vec3f(flow+vec2f(.31*sweep,.24*bend),q.x-crest);
}`,[lace])

const roller = wgslFn(`fn cutterRoll(q:vec2f,r:vec4f,sea:vec3f,t:f32,drive:vec4f,turn:vec3f,signSide:f32,mark:vec4f)->vec4f{
  let immersion=select(sea.y-r.y,mark.x,mark.y>=mark.x);
  let entry=engaged(r.w,immersion);
  let closing=smoothstep(.11,2.47,mark.w);
  let side=smoothstep(.01,.17,q.y)*(1.-smoothstep(.56,.99,q.y));
  let slam=drive.w*exp(-35.*(q.y-.22)*(q.y-.22));
  let flow=bowCurrent(q,turn.z,signSide,t);
  let form=exp(-46.*flow.z*flow.z);
  let noise=.52+.62*bowNoise(flow.xy*2.6);
  let foot=smoothstep(-.43,.13,immersion+.28*q.y);
  let load=clamp(.16+.51*foot+.42*closing+.38*slam,.0,1.);
  let engagedForm=side*entry*smoothstep(.6,8.6,drive.z)*load;
  let crossFlow=signSide*(turn.x+turn.y*r.w);
  let raise=1.+.38*clamp(crossFlow/max(2.,drive.z),-1.,1.);
  let rise=(.39+.38*slam+.18*closing)*form*noise*engagedForm*(1.26-q.y*.61)*raise;
  return vec4f(sea+vec3f(0.,.029+rise,0.),engagedForm);
}`,[keel,rollField])

const whitewater = wgslFn(`fn cutterFoam(q:vec2f,t:f32,travel:f32,bank:f32,key:vec3f,sun:vec3f,p:vec3f)->vec4f{
  let flow=bowCurrent(q,travel,bank,t);
  let cells=bowNoise(flow.xy*2.8);
  let warp=flow.xy+vec2f(.13,-.17)*(cells-.5);
  let churn=bowNoise(warp*vec2f(11.2,6.4));
  let fine=warp*36.+churn*.91;
  let pixel=max(length(dpdx(fine)),length(dpdy(fine)));
  let fizz=mix(bowNoise(fine),.5,smoothstep(.25,1.2,pixel));
  let crest=1.-smoothstep(.012,.27,abs(flow.z+.115*(churn-.5)));
  let feather=smoothstep(.0,.29,q.x)*(1.-smoothstep(.65,.96,q.x));
  let lace=1.-smoothstep(.015,.095,abs(churn-.53));
  let coverage=smoothstep(.45,.96,.33*cells+.35*churn+.23*fizz+.27*crest+.13*lace);
  let area=cross(dpdx(p),dpdy(p));
  let n=area*sign(area.y)*inverseSqrt(max(1e-16,dot(area,area)));
  let diffuse=.48+.52*saturate(dot(sun,mix(vec3f(0.,1.,0.),n,.62)));
  let white=(vec3f(.47,.59,.66)+key*.76*diffuse)*(.56+.34*churn+.4*fizz+.12*lace);
  let veil=smoothstep(.19,.74,.44*cells+.35*churn+.29*fizz);
  let shade=mix(vec3f(.019,.149,.16),white,coverage*veil);
  return vec4f(shade,feather*(.18*crest+.6*coverage*veil));
}`,[rollField])

// Work backwards from a displaced water vertex to the chine that
// released it. Across the shoulder, travel time grows with distance
// from the hull. Sample the same launch history as the spray.
const section=wgslFn(`fn cutterSection(p:vec3f,hull:mat4x4f,drive:vec4f,turn:vec3f)->vec4f{
  let rel=p.xz-hull[3].xz;
  if(dot(rel,rel)>196.){return vec4f(0.);}
  let beam=dot(rel,vec2f(drive.y,-drive.x));
  let along=dot(rel,drive.xy);
  let v=clamp((6.65-along)/14.8,0.,1.);
  let u=clamp((abs(beam)-chine(along)+.49)/(.95+3.43*pow(v,.83)),0.,1.);
  let age=.39*u*u;
  let z=along+.66*drive.z*age;
  let q=(6.65-z)/14.8;
  let across=abs(beam+age*(turn.x+z*turn.y));
  return vec4f((across-chine(z)+.49)/(.95+3.43*pow(max(q,0.),.83)),q,beam,z);
}`,[keel])

const bank=wgslFn(`fn cutterBank(q:vec4f,mark:vec4f,t:f32,drive:vec4f,turn:vec3f)->vec2f{
  let side=sign(q.z);
  let flow=bowCurrent(q.xy,turn.z,side,t);
  let closing=smoothstep(.11,2.47,mark.w);
  let slam=drive.w*exp(-35.*(q.y-.22)*(q.y-.22));
  let foot=smoothstep(-.43,.13,mark.x+.28*q.y);
  let press=clamp(.16+.51*foot+.42*closing+.38*slam,.0,1.);
  let sideLoad=1.+.38*clamp(side*(turn.x+turn.y*q.w)/max(2.,drive.z),-1.,1.);
  let entry=engaged(q.w,mark.x)*smoothstep(.6,8.6,drive.z)*press*sideLoad;
  let reach=smoothstep(.01,.18,q.y)*(1.-smoothstep(.54,.93,q.y));
  let root=smoothstep(0.,.24,q.x)*(1.-smoothstep(.71,1.,q.x));
  let ripple=bowNoise(flow.xy*3.4);
  let mass=root*reach*entry*exp(-14.*flow.z*flow.z);
  let rise=mass*(.295+.26*slam+.145*closing)*(.71+.42*ripple);
  return vec2f(rise,mass);
}`,[keel,rollField])

const aerate=wgslFn(`fn cutterAir(rgb:vec3f,p:vec3f,density:f32,t:f32,key:vec3f)->vec3f{
  if(density<.006){return rgb;}
  let q=p.xz+vec2f(.39,-.23)*p.y;
  let swirl=bowNoise(q*3.4+.46*t);
  // Keep pores on near-vertical faces too. Their spacing must not
  // stretch with the horizontal projection as the crest rises.
  let across=vec2f(p.x+.71*p.z,p.y+.27*p.z);
  let churn=bowNoise(q*8.+across*6.3+swirl*1.6);
  let grains=bowNoise(across*64.+churn*1.7);
  let pockets=bowNoise(p.zy*19.+vec2f(p.x*7.,t*2.)+.6*grains);
  let air=smoothstep(.28,1.,.75*density+.26*swirl+.37*churn+.48*grains+.31*pockets-.63);
  let body=mix(rgb,vec3f(.052,.24,.25),.68*smoothstep(.02,.6,density));
  let white=(vec3f(.44,.55,.61)+key*.36)*(.44+.36*churn+.42*grains+.12*pockets);
  return mix(body,white,air);
}`,[lace])

// Emit jets along the stem and lighter sheeting along the broadside. The
// source follows roll and pitch, while the airborne arc uses world gravity.
const origin = wgslFn(`fn cutterSource(r:vec4f,u:vec4f,t:f32,poses:texture_2d<f32>)->mat4x4f{
  let life=select(.4+.67*u.z,.75+.87*u.z,u.x>.5);
  let phase=fract(t/life+r.w);
  let age=life*phase;
  let row=age*${bowRate}.;
  let i=i32(floor(row));
  let a=fract(row);
  let centre=mix(textureLoad(poses,vec2i(0,i),0),textureLoad(poses,vec2i(0,i+1),0),a);
  let port=mix(textureLoad(poses,vec2i(1,i),0),textureLoad(poses,vec2i(1,i+1),0),a);
  let fore=mix(textureLoad(poses,vec2i(2,i),0),textureLoad(poses,vec2i(2,i+1),0),a);
  let motion=mix(textureLoad(poses,vec2i(3,i),0),textureLoad(poses,vec2i(3,i+1),0),a);
  // Reuse part of the droplet field at the rolling lip. Spread births
  // across its width and along the shoulder, away from the keel seam.
  let lip=u.y>.62;
  let z=select(6.11-10.15*pow(r.y,2.7),5.5-9.6*r.y,lip);
  let v=(6.65-z)/14.8;
  let width=.95+3.43*pow(v,.83);
  let offset=select(.04+.27*r.z,width*(.41+.27*v+.34*r.z)-.49,lip);
  let x=r.x*(chine(z)+offset);
  let at=centre.xyz+x*port.xyz+z*fore.xyz;
  let bearing=vec2f(centre.w,port.w);
  let speed=motion.xy+motion.w*vec2f(at.z-centre.z,centre.x-at.x);
  return mat4x4f(vec4f(at,z),vec4f(bearing,motion.z,fore.w),vec4f(speed,age,phase),vec4f(0.));
}`,[keel])

const sourceMark=wgslFn(`fn cutterMark(birth:mat4x4f)->vec3f{
  return vec3f(birth[0].yw,birth[2].z);
}`)
const sourceXZ=wgslFn(`fn cutterXZ(birth:mat4x4f)->vec2f{return birth[0].xz;}`)

const launch = wgslFn(`fn cutterJet(r:vec4f,u:vec4f,birth:mat4x4f,
  gale:f32,sea:f32,closing:f32)->mat3x3f{
  let src=birth[0];
  let drive=birth[1];
  let launchVelocity=birth[2].xy;
  let age=birth[2].z;
  let phase=birth[2].w;
  let mist=u.x>.5;
  let entry=engaged(src.w,sea-src.y)*smoothstep(-.78,-.32,sea-src.y);
  let bow=smoothstep(-1.,4.5,src.w);
  let power=smoothstep(.8,8.,drive.z);
  let tangent=drive.xy;
  let normal=vec2f(tangent.y,-tangent.x)*r.x;
  let sweep=clamp(dot(normal,launchVelocity)/max(2.,drive.z),-1.,1.);
  let impulse=(power*(.38+.42*bow)+.67*drive.w*bow*smoothstep(.6,2.,drive.z))*(1.+.42*sweep);
  let kick=normal*((1.3+3.6*r.z)*impulse)-tangent*(drive.z*(.42+.54*u.y));
  let deck=gale*power*bow*smoothstep(.94,1.83,sea-src.y+drive.w*1.69);
  let runoff=u.y<.18&&deck>.01;
  let velocity=select(kick+launchVelocity,launchVelocity*.87+normal*.68,runoff);
  let lip=u.y>.62;
  // The fastest edge of the sheet clears the rolling shoulder. Closing
  // speed at release supplies the extra vertical impulse, even when
  // the bow has already lifted clear by the time the drops fall.
  let edge=bow*smoothstep(.68,.995,u.z)*select(1.,0.,mist||runoff);
  let throwSpeed=edge*(1.53*impulse+.39*max(0.,closing)*power);
  let lift=select((1.36+3.79*u.z*u.z+select(0.,.48,lip))*impulse+throwSpeed,-.38,runoff);
  let head=power*entry*(.23+.18*drive.w+.14*smoothstep(.11,2.47,closing));
  let level=select(sea+.07+.19*(u.w-.45)+head*select(.18,1.07,lip),src.y+1.42,runoff);
  let fade=smoothstep(.0,.04,phase)*(1.-smoothstep(.51,1.,phase));
  let weight=fade*select(entry*impulse,deck,runoff);
  let clot=u.w>.81;
  // Keep a wet foot on the rail. Expand the lighter fraction as the
  // thicker ligaments neck down into small drops above it.
  let neck=1.-.81*smoothstep(.04,.32+.17*r.y,age);
  let width=select(.002+.009*u.w*u.w,.007+.047*neck*r.z*r.z,clot)+edge*(.003+.006*r.z);
  let radius=select(width,(.11+.24*age)*(.63+.74*r.z),mist);
  let mass=select(select(.89,.24,clot),.096,mist)*select(.32,1.05,lip)+edge*1.08;
  return sprayFlight(vec3f(src.x,level,src.z),vec3f(velocity.x,lift,velocity.y),age,
    select(.74,4.2,mist),vec3f(-2.7,0.,.56),radius,weight*mass);
}`,[keel,flight])

export function cutterSurface(bands:Bands){
  const sample = (index: number, p: Node<'vec2'>) => {
    const { shape, length, size } = bands.bands[index]
    return texture(shape, p.div(length).add(.5 / size)).level(float(0))
  }
  function inverse(point: Node<'vec2'>) {
    // Two fixed-point iterations undo horizontal chop at the contact.
    const first = point.sub(sample(0, point).xz)
    return point.sub(sample(0, first).xz.add(sample(1, first).xz))
  }
  function surface(point: Node<'vec2'>) {
    const second = inverse(point)
    return sample(0, second).y.add(sample(1, second).y).add(sample(2, second).y)
  }
  return {surface,inverse}
}

/** Forefoot jets and broken bow shoulders for a 14 m planing cutter.
 * The borrowed hull transform has +Z forward, Y=0 at the static waterline.
 * Call after posing the hull. Wave maps are sampled directly on the GPU. */
export function createBowSpray(scene: Scene, root: Object3D, bands: Bands, sky: Sky, pool?: InteractionField,gale=false,high=true,
    film?:ReturnType<typeof plating>,water?:MeshBasicNodeMaterial) {
  const hull = uniform(new Matrix4())
  const drive = uniform(new Vector4())
  const t = uniform(0)
  const turn = uniform(new Vector3())
  const history=createBowHistory()
  const poses=new DataTexture(history.data,4,bowRows,RGBAFormat,FloatType)
  const trail=texture(poses)
  const key = sky.sunColor
  const {surface,inverse}=cutterSurface(bands)
  function side(sign: number) {
    const geometry = new PlaneGeometry(1, 1, 36, 160)
    const frame = breaker({ q: uv(), side: uniform(sign), hull, t,poses:trail }) as Node<'vec4'>
    const sea=bowContact(inverse(frame.xz),bands,pool)
    const mark=film?.sample(frame.w,float(sign),float(0),uv().x.pow(2).mul(.39))??vec4(0,-1,0,0)
    const crest = roller({ q: uv(), r: frame, sea, t, drive, turn, signSide:uniform(sign),mark }) as Node<'vec4'>
    const foam = whitewater({ q: uv(), t, travel:turn.z, bank:uniform(sign), key, sun:sky.sun, p:positionWorld }) as Node<'vec4'>
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide })
    material.forceSinglePass = true
    material.positionNode = crest.xyz
    material.opacityNode = foam.w.mul(varying(crest.w))
    material.colorNode = foam.xyz
    const mesh = new Mesh(geometry, material)
    mesh.renderOrder = 3
    mesh.frustumCulled = false
    mesh.name = 'Breaking bow shoulder'
    return mesh
  }
  const field=sprayField(scene,sky.sun,vec3(.36,.46,.52).add(key.mul(.26)),high)
  function jets(mist:boolean,count:number){
    const seed = new InstancedBufferAttribute(new Float32Array(count * 4), 4)
    const impulse = new InstancedBufferAttribute(new Float32Array(count * 4), 4)
    let number = 521 + count
    const random = () => (number = (Math.imul(number, 1664525) + 1013904223) >>> 0) / 4294967296
    for (let i = 0; i < count; i++) {
      seed.setXYZW(i, i % 2 ? 1 : -1, random(), random(), random())
      impulse.setXYZW(i, Number(mist), random(), random(), random())
    }
    const r = attribute('bowSeed', 'vec4'), u = attribute('bowImpulse', 'vec4')
    const birth = origin({ r, u, t, poses:trail }) as Node<'mat4'>
    const src=sourceMark(birth) as Node<'vec3'>
    const mark=film?.sample(src.y,r.x,float(0),src.z)
    const sea=mark?src.x.add(mark.x):surface(sourceXZ(birth) as Node<'vec2'>)
    const particle=launch({r,u,birth,gale:Number(gale),sea,closing:mark?.w??float(0)}) as Node<'mat3'>
    const mesh=field.add(count,particle,hull.mul(vec4(0,0,0,1)).xyz,mist?undefined:1/160)
    mesh.geometry.setAttribute('bowSeed',seed)
    mesh.geometry.setAttribute('bowImpulse',impulse)
    return mesh
  }
  const spray=[jets(true,high?8192:2048),jets(false,high?122880:30720)]
  const objects:Mesh<PlaneGeometry,MeshBasicNodeMaterial>[]=[]
  if(film&&water){
    // Lift and shade the ocean triangles themselves. A separate sheet
    // leaves the hull visible through the crest and the spray depth
    // test sees the original waterline beneath it.
    const base=water.positionNode as Node<'vec3'>
    const lift=Fn(()=>{
      const result=vec2(0).toVar()
      const q=section(base,hull,drive,turn) as Node<'vec4'>
      If(q.x.sub(.5).abs().max(q.y.sub(.5).abs()).lessThan(.5),()=>{
        const mark=film.sample(q.w,q.z,float(0),q.x.pow(2).mul(.39))
        result.assign(bank(q,mark,t,drive,turn))
      })
      return result
    })()
    water.positionNode=base.add(vec3(0,lift.x,0))
    water.colorNode=aerate(water.colorNode!,positionWorld,varying(lift.y),t,key) as Node<'vec3'>
  }else{
    objects.push(side(1),side(-1))
    scene.add(...objects)
  }
  let disposed = false
  // Record motion even when capture advances several ticks between draws.
  // History accepts the same instant again when presenting the final pose.
  function record(time:number,pose:BowPose){
    if(disposed)throw Error('Bow spray has been disposed')
    root.updateWorldMatrix(true,false)
    return history.update(time,root.matrixWorld,pose)
  }
  return {
    field,record,
    update(time: number, pose: BowPose, enabled = true) {
      const track=record(time,pose)
      t.value=time
      hull.value.copy(root.matrixWorld)
      drive.value.set(Math.sin(pose.heading),Math.cos(pose.heading),enabled?track.speed:0,Math.max(0,Math.min(1,pose.impact)))
      turn.value.set(track.slip,track.yaw,track.distance)
      if(enabled&&track.active)poses.needsUpdate=true
      for(const mesh of objects)mesh.visible=enabled&&track.speed>.6
      for(const mesh of spray)mesh.visible=enabled&&track.active
      field.update()
    },
    dispose() {
      if (disposed) return
      disposed = true
      field.dispose()
      poses.dispose()
      for (const mesh of objects) {
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
