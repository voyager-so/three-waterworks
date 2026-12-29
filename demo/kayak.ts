import {grain} from './vessel-paint'
import {
  AdditiveBlending,DoubleSide,Group,Mesh,MeshBasicNodeMaterial,Object3D,PlaneGeometry,
  Vector3 as V,type BufferGeometry,type Node,type Scene,
} from 'three/webgpu'
import {attribute,cameraPosition,normalWorld,positionGeometry,positionWorld,uniform,uv,wgslFn} from 'three/tsl'
import {
  bladeCentre,bowLight,grip,kayakHead,kayakHull,kayakJacket,kayakPaddle,kayakSleeve,
} from './kayak-geometry'

const light=wgslFn(`fn runningLight(p:vec3f,eye:vec3f,n:vec3f,base:vec3f,kind:f32,lantern:vec3f,q:vec3f)->vec3f{
  let v=normalize(eye-p);
  let face=n*select(-1.,1.,dot(n,v)>0.);
  let moon=normalize(vec3f(-.55,.36,-.74));
  let warm=lantern-p;
  let dist=max(.0001,dot(warm,warm));
  let sun=warm*inverseSqrt(dist);
  let bright=vec3f(1.,.394,.084)*(1.68/(.12+dist));
  let key=vec3f(.31,.82,2.04);
  let sky=vec3f(.132,.238,.526)*(.72+.35*face.y);
  let deck=vec3f(0.,.85,1.09)*exp(-2.6*abs(p.y))*(.51-.37*face.y);
  let diffuse=sky+key*saturate(dot(moon,face))+deck+bright*(.25+.97*saturate(dot(sun,face)));
  let fresnel=pow(1.-saturate(dot(face,v)),3.);
  let clear=select(.14,.78,kind>.5);
  let r=reflect(-v,face);
  let shine=pow(saturate(dot(r,moon)),76.)*key+pow(saturate(dot(r,sun)),86.)*bright;
  let edge=vec3f(.21,.57,1.)*fresnel*(.22+.77*saturate(dot(moon,face)+.47));
  let salt=chalk(vec2f(q.z+.42*q.x,q.y)*143.);
  let wet=1.-smoothstep(.018,.116,p.y+.043*salt);
  let coast=1.-smoothstep(.01,.11,r.y+.021*(salt-.5));
  let image=mix(vec3f(.019,.053,.14),vec3f(.002,.008,.017),coast);
  let cockpit=length((q.xz+vec2f(0.,.11))*vec2f(3.6,1.97));
  let ao=1.-.69*(1.-smoothstep(.51,1.36,cockpit))*smoothstep(.12,.18,q.y);
  let paint=base*(.88+.17*salt)*diffuse*ao*(.81-.46*wet);
  let pigment=paint+shine*clear+edge*.69+image*(.09+fresnel+.48*wet);
  let body=select(pigment,pigment+vec3f(12.,4.87,.72),kind>1.5&&kind<2.5);
  return select(body,pigment+vec3f(.021,.104,.128),kind>2.5);
}`,[grain])
const halo=wgslFn(`fn lanternGlass(uv:vec2f)->f32{
  let d=length(uv-.5)*2.;
  return (exp(-9.*d)*1.24+.11*exp(-4.6*d*d))*(1.-smoothstep(.75,1.,d));
}`)

const up=new V(0,1,0)
const upper=.319,lower=.348
export const strokePeriod=1.6

/** Blade centres are ordered by increasing local X (starboard, port).
 * Absolute time controls the cadence. Reducing rate feathers the stroke
 * until the paddle rests across the spray skirt clear of the water. */
export function createKayak(scene:Scene){
  const root=new Group()
  root.name='Expedition kayak'
  const lamp=new Object3D()
  lamp.name='Bow lantern'
  lamp.position.copy(bowLight)
  root.add(lamp)
  const lampWorld=new V()
  const lantern=uniform(lampWorld).onRenderUpdate(()=>lamp.getWorldPosition(lampWorld))
  const paint=new MeshBasicNodeMaterial({side:DoubleSide})
  paint.colorNode=light(positionWorld,cameraPosition,normalWorld,attribute('color','vec3'),
    attribute('coating','float'),lantern,positionGeometry) as Node<'vec3'>
  const geometry=new Set<BufferGeometry>()
  function part(name:string,g:BufferGeometry,parent:Object3D=root){
    const mesh=new Mesh(g,paint)
    mesh.name=name
    geometry.add(g)
    parent.add(mesh)
    return mesh
  }
  part('Sea kayak',kayakHull())
  const seat=part('Paddler',kayakJacket())
  seat.position.set(0,.147,-.117)
  const head=part('Watch cap',kayakHead(),seat)
  head.position.set(0,.52,.022)
  const paddle=part('Paddle',kayakPaddle())
  const upperArm=kayakSleeve(true),forearm=kayakSleeve(false)
  const blades:[Object3D,Object3D]=[new Object3D(),new Object3D()]
  const arms=blades.map((probe,i)=>{
    const side=i*2-1
    probe.position.set(bladeCentre*side,0,0)
    probe.name='Blade '+i
    paddle.add(probe)
    return {side,upper:part('Upper arm '+i,upperArm),lower:part('Forearm '+i,forearm)}
  })

  // A depth-tested, additive glow leaves silhouettes of the cage intact.
  const emitter=new MeshBasicNodeMaterial({blending:AdditiveBlending,transparent:true,depthWrite:false})
  emitter.color.set(0xff9f34)
  emitter.opacityNode=halo(uv()) as Node<'float'>
  const glass=new Mesh(new PlaneGeometry(.97,.97),emitter)
  glass.name='Lantern bloom'
  glass.renderOrder=7
  lamp.add(glass)
  const cameraRotation=root.quaternion.clone()
  glass.onBeforeRender=(_renderer,_scene,camera)=>{
    camera.getWorldQuaternion(cameraRotation)
    root.getWorldQuaternion(glass.quaternion).invert().multiply(cameraRotation)
    glass.updateMatrixWorld()
  }
  scene.add(root)

  const shoulder=new V(),hand=new V(),joint=new V(),axis=new V(),pole=new V(),aim=new V()
  function align(o:Object3D,a:V,b:V,span:number){
    o.position.copy(a)
    aim.subVectors(b,a)
    o.scale.y=aim.length()/span
    o.quaternion.setFromUnitVectors(up,aim.normalize())
  }
  function update(time:number,rate:number){
    if(!Number.isFinite(time)||!Number.isFinite(rate))throw RangeError('Invalid paddle motion')
    const amp=Math.min(1,Math.max(0,rate))
    const phi=(time%strokePeriod)*(Math.PI*2/strokePeriod)
    const pull=amp*Math.cos(phi),reach=amp*Math.sin(phi)
    const drive=amp*Math.sin(2*phi),lift=amp*Math.cos(2*phi)
    seat.rotation.set(.138+.042*drive+.022*Math.sin(2.67*time),.44*reach,-.078*pull,'YXZ')
    head.rotation.set(-.074+.04*lift,-.23*reach+.13*Math.sin(time*.84),.046*pull)
    paddle.position.set(.078*pull,.443+.131*amp-.042*lift,.295-.093*drive)
    // Positive local X dips on the first power stroke. Yaw pulls the
    // immersed blade aft as the opposite hand drives toward the bow.
    paddle.rotation.set(.16*drive,.676*reach,-.865*pull,'YZX')
    for(const arm of arms){
      const s=arm.side
      shoulder.set(.187*s,.425,.005).applyQuaternion(seat.quaternion).add(seat.position)
      hand.set(grip*s,0,0).applyQuaternion(paddle.quaternion).add(paddle.position)
      axis.subVectors(hand,shoulder)
      const d=Math.max(.001,axis.length())
      axis.divideScalar(d)
      const along=(d*d+upper*upper-lower*lower)/(2*d)
      const bend=Math.sqrt(Math.max(0,upper*upper-along*along))
      // Two-link IK. Project an outward/downward elbow preference into
      // the circle of valid joints around the shoulder-to-hand line.
      pole.set(.88*s,-.67,-.53)
      pole.addScaledVector(axis,-axis.dot(pole)).normalize()
      joint.copy(shoulder).addScaledVector(axis,along).addScaledVector(pole,bend)
      align(arm.upper,shoulder,joint,upper)
      align(arm.lower,joint,hand,lower)
    }
    root.updateWorldMatrix(true,true)
  }
  update(0,1)
  let disposed=false
  return {root,blades,lamp,update,dispose(){
    if(disposed)return
    disposed=true
    root.removeFromParent()
    for(const g of geometry)g.dispose()
    paint.dispose();glass.geometry.dispose();emitter.dispose()
  }}
}
