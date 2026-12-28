import {
  AdditiveBlending, DoubleSide, Float32BufferAttribute, InstancedBufferAttribute,
  InstancedBufferGeometry, InstancedMesh, Mesh, MeshBasicNodeMaterial,
  Object3D, PlaneGeometry, Vector3, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraPosition, cameraWorldMatrix, positionGeometry, positionWorld, uniform, uv, wgslFn,
} from 'three/tsl'
import type { createOceanSky } from '../src/spectral/sky'
import type { createSpectralProbe } from '../src/spectral/probe'
import { Batch, type Tint } from './assets-geometry'

type Light=Pick<ReturnType<typeof createOceanSky>,'sun'|'sunColor'|'haze'>
type Probe=Pick<ReturnType<typeof createSpectralProbe>,'sample'>
const v=(x:number,y:number,z:number)=>new Vector3(x,y,z)
const {sin,cos,PI}=Math
const steel=0x7d9194,black=0x101923,ivory=0xffecd4,red=0xeb2617,green=0x08c884
const lampY=4.43,gates=5
const ring=(a:number,r:number,y:number)=>v(r*cos(a),y,r*sin(a))

// Sixteen-sided welded float, rubber rubbing strake and a square truss.
// The topmarks remain distinct even if the flashing lenses are unlit.
class Buoy extends Batch{
  finish=0
  private ids:number[]=[]
  override vertex(p:Vector3,tint:Tint){
    super.vertex(p,tint)
    this.ids.push(this.finish)
  }
  float(y:number,top:number,r:number,end:number,tint:number){
    this.rod(v(0,y,0),v(0,top,0),r,tint,end,20)
  }
  hoop(y:number,r:number,tube:number,tint:number,n=12){
    for(let i=0;i<n;i++){
      const a=i*2*PI/n
      this.rod(ring(a,r,y),ring(a+2*PI/n,r,y),tube,tint,tube,5)
    }
  }
  build(){
    const g=this.geometry(false)
    g.setAttribute('coating',new Float32BufferAttribute(this.ids,1))
    return g
  }
}

function hull(port:boolean){
  const b=new Buoy(4200)
  const paint=port?red:green
  b.float(-1.48,-.55,.41,1.31,black)
  b.float(-.55,.265,1.31,1.43,paint)
  b.float(.265,.405,1.49,1.49,black)
  b.float(.405,.644,1.43,1.41,paint)
  b.float(.644,.834,1.41,1.36,ivory)
  b.float(.834,1.037,1.36,1.33,paint)
  b.float(1.037,1.111,1.35,1.35,steel)
  b.float(1.111,1.163,1.33,1.23,paint)
  b.float(1.163,1.252,.57,.54,black)
  b.float(1.252,1.3,.49,.49,steel)
  for(let i=0;i<12;i++){
    const a=PI*i/6
    b.rod(ring(a,1.456,.4),ring(a,1.358,1.014),.067,black,.062,6)
    b.rod(ring(a,1.3,1.096),ring(a,1.3,1.142),.046,steel,.042,6)
    if(i%2===0)b.rod(ring(a,1.14,1.14),ring(a,1.14,1.58),.029,steel,.026,6)
  }
  b.hoop(1.58,1.14,.027,steel)
  const corner=(i:number,j:number)=>ring((i+.5)*.5*PI,.64-j*.091,1.165+.767*j)
  for(let i=0;i<4;i++){
    b.rod(corner(i,0),corner(i,3),.085,paint,.06)
    for(let j=0;j<3;j++){
      b.rod(corner(i,j+1),corner(i+1,j+1),.034,paint,.034,5)
      const k=i+(j%2)
      b.rod(corner(k,j),corner(2*i+1-k,j+1),.033,ivory,.033,5)
    }
  }
  // Service ladder and the signal housing.
  for(const s of [-1,1])b.rod(v(s*.18,1.15,-.68),v(s*.18,3.54,-.48),.026,steel)
  for(let i=0;i<9;i++){
    const y=1.28+.256*i,z=-.68+.2*(y-1.15)/2.39
    b.rod(v(-.18,y,z),v(.18,y,z),.023,ivory,.023,5)
  }
  b.float(3.43,3.558,.64,.64,black)
  b.float(3.558,3.728,.64,.55,paint)
  b.float(3.728,3.87,.55,.52,ivory)
  b.float(3.87,4.134,.52,.385,paint)
  b.float(4.134,4.212,.43,.43,black)
  b.finish=port?1:2
  b.float(4.212,4.648,.326,.326,paint)
  b.finish=0
  b.float(4.648,4.754,.409,.365,black)
  b.float(4.754,5.1,.053,.053,steel)
  b.float(5.04,port?5.61:5.86,.384,port?.384:.018,paint)
  return b.build()
}

const shade=wgslFn(`fn beaconPaint(p:vec3f,eye:vec3f,tint:vec3f,coating:f32,t:f32,
  sun:vec3f,key:vec3f,air:vec3f)->vec3f{
  let face=cross(dpdx(p),dpdy(p));
  let v=normalize(eye-p);
  let n=face*inverseSqrt(max(dot(face,face),1e-24))*sign(dot(face,v));
  let edge=pow(1.-saturate(dot(n,v)),4.);
  let r=reflect(-v,n);
  let spec=pow(saturate(dot(r,sun)),79.);
  let wet=1.-smoothstep(.08,.94,p.y);
  let sky=mix(vec3f(.035,.046,.072),min(air,vec3f(1.2))*.75+.11*key,smoothstep(-.04,.15,r.y));
  let diff=vec3f(.33,.36,.47)+n.y*vec3f(.17,.17,.22)+key*saturate(dot(n,sun));
  var c=tint*diff*(1.-.21*wet)+sky*(.033+.118*wet+.52*edge)+key*spec*2.6;
  if(coating>.5){
    let pulse=pow(.5+.5*cos(t*2.51327),12.);
    c=select(vec3f(1.,.021,.006),vec3f(.018,1.,.33),coating>1.5)*(3.+14.*pulse);
  }
  let haze=1.-exp(-.0021*distance(p,eye));
  return mix(c,air,haze);
}`)

function flares(){
  const quad=new PlaneGeometry(2,2)
  const geo=new InstancedBufferGeometry()
  const anchors=new InstancedBufferAttribute(new Float32Array(gates*8),4)
  geo.instanceCount=0
  geo.setIndex(quad.index)
  geo.setAttribute('position',quad.attributes.position)
  geo.setAttribute('uv',quad.attributes.uv)
  geo.setAttribute('beaconOrigin',anchors)
  const mat=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,blending:AdditiveBlending})
  const sprite=wgslFn(`fn flareQuad(q:vec3f,a:vec4f,cam:mat4x4f)->vec3f{
    let d=length(a.xyz-cam[3].xyz);
    let size=(1.79+.011*d)*abs(a.w);
    let facing=(cam[0].xyz*q.x+cam[1].xyz*q.y);
    return a.xyz+size*facing+.36*cam[2].xyz*abs(a.w);
  }`)
  const glow=wgslFn(`fn beaconGlow(q:vec2f,a:vec4f,t:f32)->vec3f{
    let d=q*2.-1.;
    let r=dot(d,d);
    let pulse=pow(.5+.5*cos(t*2.51327),12.);
    let color=select(vec3f(.026,1.,.39),vec3f(1.,.04,.012),a.w>0.);
    let bloom=1.43*exp(-119.*r)+.23*exp(-13.*r)+.034*exp(-4.*r);
    return color*bloom*(.52+1.58*pulse)*abs(a.w);
  }`)
  const a=attribute('beaconOrigin','vec4'),clock=uniform(0)
  mat.positionNode=sprite({q:positionGeometry,a,cam:cameraWorldMatrix}) as Node<'vec3'>
  mat.colorNode=glow({q:uv(),a,t:clock}) as Node<'vec3'>
  const mesh=new Mesh(geo,mat)
  mesh.frustumCulled=false
  mesh.name='Fairway lens glows'
  return {mesh,anchors,clock}
}

// Distant low volcanic shoulders, leaving the route and setting sun clear.
// Move with the floating origin as part of the horizon, outside play space.
const landLight=wgslFn(`fn headlandLight(p:vec3f,eye:vec3f,air:vec3f,key:vec3f)->vec3f{
  // The farther ridge recedes into the same aerosol as the ocean horizon.
  let distant=smoothstep(535.,590.,distance(p,eye));
  let fog=.31+.26*distant+.14*(1.-smoothstep(0.,13.,p.y));
  let rock=vec3f(.028,.041,.057)*(.56+.7*key);
  return mix(rock,min(air,vec3f(1.4)),fog);
}`)
function headlands(light:Light,air:Node<'vec3'>){
  const b=new Batch(1600)
  for(const [heading,span,height] of [[.73,.49,34],[-.9,.54,46],[1.78,.42,54],[-2.17,.28,28],[2.83,.39,38]]){
    for(const far of [true,false]){
      const ridge=(i:number,base=false)=>{
        const u=i/72
        const a=heading+span*(2*u-1)+(far?.06:-.077)
        const d=far?623:507
        const fold=.51+.25*sin(19*u+heading)+.115*sin(37*u)+.06*cos(87*u+heading)+.047*sin(267*u)
        const h=base?-8:height*(far?1:.48)*fold*Math.pow(sin(PI*u),.45)
        return v(d*sin(a),h,d*cos(a))
      }
      for(let i=0;i<72;i++)b.quad(ridge(i,true),ridge(i),ridge(i+1),ridge(i+1,true),0xffffff)
    }
  }
  const paint=new MeshBasicNodeMaterial({side:DoubleSide})
  paint.colorNode=landLight({p:positionWorld,eye:cameraPosition,air,key:light.sunColor}) as Node<'vec3'>
  const mesh=new Mesh(b.geometry(false),paint)
  mesh.name='Distant headlands'
  return mesh
}

const rate=8
type Pose={height:number,x:number,z:number}
interface Slot {gate:number,tick:number,a:Pose,b:Pose}
function state():Slot{
  return {gate:-1,tick:0,a:{height:0,x:0,z:0},b:{height:0,x:0,z:0}}
}
function sample(probe:Probe,p:Pose,x:number,z:number,t:number){
  const water=probe.sample(x,z,t,{modeLimit:1024})
  p.height=water.height
  // A ballasted tower responds less strongly than the local tangent.
  const tilt=.62*Math.min(1,.48/Math.max(.0001,Math.hypot(water.normal.x,water.normal.z)))
  p.x=water.normal.x*tilt
  p.z=water.normal.z*tilt
}

/** Positive-Z course with red to port (+X) and green to starboard (-X).
 * Slot identities wrap in both directions. Every pose is seekable, including
 * when a boat reverses course or a cached gate reappears from over the horizon. */
export function createBeacons(scene:Scene,probe:Probe,light:Light){
  const air=light.haze(positionWorld.sub(cameraPosition))
  const glow=flares(),land=headlands(light,air)
  const paint=new MeshBasicNodeMaterial({side:DoubleSide})
  paint.colorNode=shade({p:positionWorld,eye:cameraPosition,tint:attribute('color','vec3'),
    coating:attribute('coating','float'),t:glow.clock,air,sun:light.sun,key:light.sunColor}) as Node<'vec3'>
  const marks=[true,false].map(port=>{
    const mesh=new InstancedMesh(hull(port),paint,gates)
    mesh.name=port?'Red port cans':'Green starboard cones'
    mesh.frustumCulled=false
    mesh.count=0
    return mesh
  })
  scene.add(...marks,glow.mesh,land)
  const slots=Array.from({length:gates*2},state)
  const buoy=new Object3D(),lens=new Vector3(),up=v(0,1,0),axis=new Vector3()
  let disposed=false
  function update(t:number,x:number,z:number){
    if(disposed)throw Error('Beacons disposed')
    const first=Math.max(0,Math.round((z-50)/85)-2)
    glow.clock.value=t
    let lights=0
    land.position.set(x,0,z)
    for(let side=0;side<2;side++){
      const mark=marks[side],sign=side===0?1:-1
      mark.count=0
      for(let j=0;j<gates;j++){
        const i=first+j
        const px=12*sin(i*.8)+sign*20,pz=50+i*85
        const d=Math.hypot(x-px,z-pz)
        if(d>=212.5)continue
        // Fade the angular size over the last half gate so recycled slot
        // changes are invisible even with the camera looking astern.
        const u=Math.max(0,(d-170)/42.5),scale=1-u*u*(3-2*u)
        const slot=slots[2*(i%gates)+side]
        const shift=(i*.618034+side*.5)%1
        const tick=Math.floor(t*rate+shift)
        if(slot.gate!==i||slot.tick!==tick){
          const a=(tick-shift)/rate
          if(slot.gate===i&&slot.tick===tick-1){
            const old=slot.a
            slot.a=slot.b
            slot.b=old
          }else sample(probe,slot.a,px,pz,a)
          sample(probe,slot.b,px,pz,a+1/rate)
          slot.gate=i
          slot.tick=tick
        }
        const f=t*rate+shift-tick
        const {a,b}=slot
        buoy.position.set(px,a.height+(b.height-a.height)*f,pz)
        axis.set(a.x+(b.x-a.x)*f,1,a.z+(b.z-a.z)*f).normalize()
        buoy.quaternion.setFromUnitVectors(up,axis)
        buoy.rotateY(1.37*i+sign*.44)
        buoy.scale.setScalar(scale)
        buoy.updateMatrix()
        mark.setMatrixAt(mark.count++,buoy.matrix)
        lens.set(0,lampY,0).applyMatrix4(buoy.matrix)
        glow.anchors.setXYZW(lights++,lens.x,lens.y,lens.z,sign*scale)
      }
      mark.instanceMatrix.needsUpdate=true
    }
    glow.mesh.geometry.instanceCount=lights
    glow.anchors.needsUpdate=true
  }
  return {
    update,
    dispose(){
      if(disposed)return
      disposed=true
      for(const mark of marks){
        mark.removeFromParent()
        mark.dispose()
        mark.geometry.dispose()
      }
      paint.dispose()
      for(const mesh of [glow.mesh,land]){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
