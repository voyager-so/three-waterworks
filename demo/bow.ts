import {
  DataTexture, DoubleSide, FloatType, RGBAFormat, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh,
  MeshBasicNodeMaterial, PlaneGeometry, Vector3, Vector4, type Node, type Object3D, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraWorldMatrix, float, positionGeometry, positionWorld, texture, uniform,
  uv, varying, vec3, wgsl, wgslFn,
} from 'three/tsl'
import { bowRate, bowRows, createBowHistory, type BowPose } from './bow-history'
import type { InteractionField } from '../src/interaction'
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

const breaker = wgslFn(`fn cutterFrame(q:vec2f,side:f32,hull:mat4x4f,t:f32)->vec4f{
  let z=6.65-14.8*q.y;
  let lane=.22+3.43*pow(q.y,.83);
  let widthOffset=q.x*(.73+lane)-.49;
  let bow=chine(z)+widthOffset+.037*sin(3.1*z+3.6*t+side*q.x*4.);
  return vec4f((hull*vec4f(side*bow,0.,z,1.)).xyz,z);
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

const roller = wgslFn(`fn cutterRoll(q:vec2f,r:vec4f,sea:vec3f,t:f32,drive:vec4f,turn:vec3f,signSide:f32)->vec4f{
  let entry=engaged(r.w,sea.y-r.y);
  let side=smoothstep(.01,.17,q.y)*(1.-smoothstep(.56,.99,q.y));
  let slam=drive.w*exp(-35.*(q.y-.22)*(q.y-.22));
  let flow=bowCurrent(q,turn.z,signSide,t);
  let form=exp(-46.*flow.z*flow.z);
  let noise=.52+.62*bowNoise(flow.xy*2.6);
  let engagedForm=side*entry*smoothstep(.6,7.,drive.z);
  let crossFlow=signSide*(turn.x+turn.y*r.w);
  let raise=1.+.38*clamp(crossFlow/max(2.,drive.z),-1.,1.);
  let rise=(.34+.67*slam)*form*noise*engagedForm*(1.26-q.y*.61)*raise;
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
  let crest=1.-smoothstep(.024,.34,abs(flow.z));
  let feather=smoothstep(.0,.29,q.x)*(1.-smoothstep(.65,.96,q.x));
  let lace=1.-smoothstep(.015,.095,abs(churn-.53));
  let coverage=smoothstep(.46,.93,.38*cells+.34*churn+.18*fizz+.38*crest+.13*lace);
  let area=cross(dpdx(p),dpdy(p));
  let n=area*sign(area.y)*inverseSqrt(max(1e-16,dot(area,area)));
  let diffuse=.48+.52*saturate(dot(sun,mix(vec3f(0.,1.,0.),n,.62)));
  let white=(vec3f(.47,.59,.66)+key*.76*diffuse)*(.56+.34*churn+.4*fizz+.12*lace);
  let shade=mix(vec3f(.024,.19,.20),white,coverage);
  return vec4f(shade,feather*min(1.,.18*crest+.88*coverage));
}`,[rollField])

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
  let z=6.11-10.15*pow(r.y,2.7);
  let x=r.x*(chine(z)+.04+.19*r.z);
  let at=centre.xyz+x*port.xyz+z*fore.xyz;
  let bearing=vec2f(centre.w,port.w);
  let speed=motion.xy+motion.w*vec2f(at.z-centre.z,centre.x-at.x);
  return mat4x4f(vec4f(at,z),vec4f(bearing,motion.z,fore.w),vec4f(speed,age,phase),vec4f(0.));
}`,[keel])

const sourceXZ=wgslFn(`fn cutterXZ(birth:mat4x4f)->vec2f{return birth[0].xz;}`)

const launch = wgslFn(`fn cutterJet(p:vec3f,r:vec4f,u:vec4f,birth:mat4x4f,
  cam:mat4x4f,sea:f32)->vec4f{
  let src=birth[0];
  let drive=birth[1];
  let launchVelocity=birth[2].xy;
  let age=birth[2].z;
  let phase=birth[2].w;
  let mist=u.x>.5;
  let entry=engaged(src.w,sea-src.y);
  let bow=smoothstep(-1.,4.5,src.w);
  let power=smoothstep(.8,8.,drive.z);
  let tangent=drive.xy;
  let normal=vec2f(tangent.y,-tangent.x)*r.x;
  let sweep=clamp(dot(normal,launchVelocity)/max(2.,drive.z),-1.,1.);
  let impulse=(power*(.38+.42*bow)+.67*drive.w*bow*smoothstep(.6,2.,drive.z))*(1.+.42*sweep);
  let kick=normal*((1.3+3.6*r.z)*impulse)-tangent*(drive.z*(.42+.54*u.y));
  let drag=select(1.12,1.95,mist);
  let air=1.-exp(-age*drag);
  let drift=(kick+launchVelocity)*(air/drag);
  let lift=(1.5+4.47*u.z*u.z)*impulse;
  let rise=select(age*(lift-4.905*age),air*(.39+.87*u.z)*impulse,mist);
  let base=src.xz+drift;
  let velocity=(kick+launchVelocity)*(1.-air);
  let motion=vec3f(velocity.x,lift-9.81*age,velocity.y);
  let screen=vec2f(dot(cam[0].xyz,motion),dot(cam[1].xyz,motion));
  let dir=screen/max(.001,length(screen));
  let stretch=select(min(2.8,.19*length(screen)),.62,mist);
  let q=p.xy+dir*dot(dir,p.xy)*stretch;
  let scale=select(.014+.054*u.w*u.w,(.33+.63*u.w)*(.65+age),mist);
  let offset=(cam[0].xyz*q.x+cam[1].xyz*q.y)*scale;
  let level=mix(sea,src.y,.6*smoothstep(.0,.55,age));
  let center=vec3f(base.x,level+.11+rise,base.y);
  let fade=smoothstep(.0,.08,phase)*(1.-smoothstep(.52,1.,phase))*smoothstep(-.09,.07,rise);
  let strength=select(1.24,.041,mist)*fade*entry*impulse;
  return vec4f(center+offset,strength);
}`,[keel])

const vapor = wgslFn(`fn cutterVeil(q:vec2f,seed:f32,t:f32)->f32{
  let grain=bowNoise(q*5.6+vec2f(t*.6,seed*21.));
  return (1.-smoothstep(.01,.51,length(q-.5)))*(.43+grain);
}`,[lace])

// The projected stem sheet uses the same outward curl as the smaller
// hulls. Here both the rail and local FFT height move several metres.
const stem=wgslFn(`fn stemStation(v:f32,side:f32,hull:mat4x4f)->vec3f{
  let z=6.74-4.64*v;
  return (hull*vec4f(side*chine(z),0.,z,1.)).xyz;
}`,[keel])
const shoulder=wgslFn(`fn galeShoulder(q:vec2f,side:f32,hull:mat4x4f,root:vec3f,level:f32,
    drive:vec4f,t:f32,deck:f32)->vec4f{
  let u=q.x;
  let v=q.y;
  let z=6.74-4.64*v;
  let freeboard=1.26+.037*(z-2.91)+.019*pow(max(0.,z-2.91),2.);
  let rail=2.03-.055*pow(max(0.,z-2.3),2.)-.17*pow(max(0.,z-5.),2.);
  let h=level-root.y;
  let front=smoothstep(.0,.115,v)*(1.-smoothstep(.54,1.,v));
  let slam=drive.w;
  let energy=smoothstep(-.32,.33,h+.46*slam)*smoothstep(.3,5.,drive.z);
  let flow=vec2f(u*2.3-.75*t,v*7.8-t*3.7+side*7.);
  let rib=bowNoise(flow)+.48*bowNoise(flow*3.8)-.74;
  if(deck>.5){
    // Green water crosses the rail, then falls freely beyond the gunwale.
    let head=h+1.95*slam-freeboard;
    let over=smoothstep(-.91,.18,head)*front;
    let fall=max(0.,u-.56)*1.42;
    let x=rail*min(1.,u/.56)+(.36+.66*over+.35*rib)*fall;
    let y=freeboard+.07+over*(.23+.16*rib+.13*saturate(head));
    var pos=(hull*vec4f(side*x,y,z,1.)).xyz;
    pos.y-=4.905*fall*fall;
    return vec4f(pos,over*(1.-smoothstep(.81,1.,u)));
  }
  let spread=(.57+.96*v+.51*rib)*(1.+.91*slam);
  let x=spread*(1.-cos(u*1.83))-.06;
  let pos=root+(hull*vec4f(side*x,0.,-u*u*(.77+.41*v),0.)).xyz;
  // Launch the shoulder up and out before the fan falls back.
  let flight=u*(.49+.82*slam);
  let rise=flight*(2.28+3.78*slam+.78*saturate(h)+1.45*rib-4.905*flight);
  return vec4f(pos.x,level+.028+rise*energy,pos.z,energy*front);
}`,[lace])

const skin=wgslFn(`fn tornStem(p:vec3f,q:vec2f,t:f32,side:f32,deck:f32,key:vec3f)->vec4f{
  let flow=vec2f(q.x*5.-t*3.,q.y*13.-t*6.+side*11.);
  let broad=bowNoise(flow);
  let middle=bowNoise(flow*2.6+.74*broad);
  let pores=bowNoise(flow*10.8+middle*1.38);
  let area=cross(dpdx(p),dpdy(p));
  let shade=abs(area.y)*inverseSqrt(max(1.e-16,dot(area,area)));
  let mass=.4*broad+.36*middle+.24*pores;
  let fringe=smoothstep(.52,.97,q.x);
  // As the sheet peels off the stem, stretch opens holes before
  // detached droplets continue on the longer free trajectories.
  let shear=smoothstep(.14,.73,q.x)*(1.-deck);
  let holes=bowNoise(vec2f(q.x*15.-t*8.,q.y*52.)+1.8*middle);
  let torn=smoothstep(.18,.57,mass-.18*fringe+shear*(.57*holes-.62));
  let air=smoothstep(.32,.67,mass+.25*fringe-.19*deck);
  let white=(vec3f(.58,.73,.84)+key*(.44+shade))*(.59+.67*pores);
  let green=vec3f(.028,.21,.195)*(.67+.55*shade+.71*middle);
  return vec4f(mix(green,white,air),torn*(.64+.36*air)*(1.-smoothstep(.86,1.,q.x)));
}`,[lace])

/** Forefoot jets and broken bow shoulders for a 14 m planing cutter.
 * The borrowed hull transform has +Z forward, Y=0 at the static waterline.
 * Call after posing the hull. Wave maps are sampled directly on the GPU. */
export function createBowSpray(scene: Scene, root: Object3D, bands: Bands, sky: Sky, pool?: InteractionField,gale=false) {
  const hull = uniform(new Matrix4())
  const drive = uniform(new Vector4())
  const t = uniform(0)
  const turn = uniform(new Vector3())
  const history=createBowHistory()
  const poses=new DataTexture(history.data,4,bowRows,RGBAFormat,FloatType)
  const trail=texture(poses)
  const key = sky.sunColor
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
  function stemSheet(sign:number,runoff:boolean){
    const side=float(sign),deck=float(Number(runoff))
    const root=stem({v:uv().y,side,hull}) as Node<'vec3'>
    const at=shoulder({q:uv(),side,hull,root,level:surface(root.xz),drive,t,deck}) as Node<'vec4'>
    const rgba=skin({p:positionWorld,q:uv(),t,side,deck,key}) as Node<'vec4'>
    const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide})
    material.forceSinglePass=true
    material.positionNode=at.xyz
    material.colorNode=rgba.xyz
    material.opacityNode=rgba.w.mul(varying(at.w))
    const mesh=new Mesh(new PlaneGeometry(1,1,36,92),material)
    mesh.name=runoff?'Cutter deck runoff':'Cutter slam sheet'
    mesh.frustumCulled=false
    mesh.renderOrder=4
    return mesh
  }
  function side(sign: number) {
    const geometry = new PlaneGeometry(1, 1, 36, 160)
    const frame = breaker({ q: uv(), side: uniform(sign), hull, t }) as Node<'vec4'>
    const sea=bowContact(inverse(frame.xz),bands,pool)
    const crest = roller({ q: uv(), r: frame, sea, t, drive, turn, signSide:uniform(sign) }) as Node<'vec4'>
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
  function jets(mist: boolean, count: number) {
    const geometry = new InstancedBufferGeometry()
    const plane = new PlaneGeometry()
    geometry.setIndex(plane.index)
    geometry.setAttribute('position', plane.attributes.position)
    geometry.setAttribute('uv', plane.attributes.uv)
    const seed = new InstancedBufferAttribute(new Float32Array(count * 4), 4)
    const impulse = new InstancedBufferAttribute(new Float32Array(count * 4), 4)
    let number = 521 + count
    const random = () => (number = (Math.imul(number, 1664525) + 1013904223) >>> 0) / 4294967296
    for (let i = 0; i < count; i++) {
      seed.setXYZW(i, i % 2 ? 1 : -1, random(), random(), random())
      impulse.setXYZW(i, Number(mist), random(), random(), random())
    }
    geometry.setAttribute('bowSeed', seed)
    geometry.setAttribute('bowImpulse', impulse)
    geometry.instanceCount = count
    const r = attribute('bowSeed', 'vec4'), u = attribute('bowImpulse', 'vec4')
    const birth = origin({ r, u, t, poses:trail }) as Node<'mat4'>
    const particle = launch({ p: positionGeometry, r, u, birth,
      cam: cameraWorldMatrix, sea: surface(sourceXZ(birth) as Node<'vec2'>) }) as Node<'vec4'>
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
    material.positionNode = particle.xyz
    const opacity = mist
      ? vapor({ q: uv(), seed: varying(r.w), t }) as Node<'float'>
      : uv().sub(.5).length().mul(2).oneMinus().max(0).pow(1.23)
    material.opacityNode = opacity.mul(varying(particle.w)).mul(gale&&mist?.19:1).min(1)
    material.colorNode = vec3(.56, .73, .78).add(key.mul(mist ? .67 : 1.54))
    const mesh = new Mesh(geometry, material)
    mesh.renderOrder = mist ? 4 : 5
    mesh.frustumCulled = false
    mesh.name = mist ? 'Bow mist' : 'Bow spray'
    return mesh
  }
  const objects = [side(1), side(-1), jets(true, 1536), jets(false, 24576)]
  if(gale)for(const sign of [-1,1])objects.push(stemSheet(sign,false),stemSheet(sign,true))
  scene.add(...objects)
  let disposed = false
  return {
    update(time: number, pose: BowPose, enabled = true) {
      if (disposed) throw Error('Bow spray has been disposed')
      root.updateWorldMatrix(true, false)
      const track=history.update(time,root.matrixWorld,pose)
      t.value=time
      hull.value.copy(root.matrixWorld)
      drive.value.set(Math.sin(pose.heading),Math.cos(pose.heading),track.speed,Math.max(0,Math.min(1,pose.impact)))
      turn.value.set(track.slip,track.yaw,track.distance)
      if(enabled&&track.active)poses.needsUpdate=true
      for(let i=0;i<objects.length;i++)objects[i].visible=enabled&&(i<2||i>=4?track.speed>.6:track.active)
    },
    dispose() {
      if (disposed) return
      disposed = true
      poses.dispose()
      for (const mesh of objects) {
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
