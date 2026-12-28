import { DoubleSide, Group, Mesh, MeshBasicNodeMaterial, Vector3, type Node, type Scene } from 'three/webgpu'
import { attribute, cameraPosition, positionWorld, uniform, wgslFn } from 'three/tsl'
import { airframe, cable, hoist, hook, rotor, tailHub } from './helicopter-model'
import { aircraftShadow } from './helicopter-shadow'

const paint=wgslFn(`fn rescueCoat(p:vec3f,eye:vec3f,c:vec3f,kind:f32,sun:vec3f,t:f32)->vec3f{
  let a=cross(dpdx(p),dpdy(p));
  let v=normalize(eye-p);
  let n=a*inverseSqrt(max(1e-24,dot(a,a)))*sign(dot(a,v));
  let r=reflect(-v,n);
  let nv=saturate(dot(v,n));
  let l=saturate(dot(sun,n));
  let h=saturate(dot(r,sun));
  let dusk=1.-smoothstep(.09,.55,sun.y);
  let key=mix(vec3f(2.65,2.11,1.61),vec3f(2.25,.93,.41),dusk);
  let ambient=mix(vec3f(.117,.183,.236),vec3f(.51,.65,.84),n.y*.5+.5);
  let sky=mix(vec3f(1.09,1.12,1.19),vec3f(.112,.285,.56),sqrt(saturate(r.y*1.3)));
  let ocean=mix(vec3f(.025,.073,.089),vec3f(.35,.49,.51),pow(saturate(1.+r.y),7.));
  let env=mix(ocean,sky,smoothstep(-.023,.019,r.y))+key*(.41*pow(h,16.)+4.*pow(h,162.));
  let fresnel=pow(1.-nv,4.);
  let id=i32(round(kind));
  if(id==1){return c+env*(.155+.62*fresnel)+key*pow(h,520.);}
  if(id==2){return c*(.48*ambient+.35*key*l+env*.77);}
  if(id==3){return c*(ambient+key*l)+env*.027;}
  if(id==4){return c*5.;}
  if(id==5||id==6){return c*3.8;}
  if(id>=7){
    let phase=fract(t*.87);
    let pulse=select(phase<.115,abs(phase-.5)<.034||abs(phase-.652)<.031,id==8);
    return c*select(.42,14.,pulse);
  }
  return c*(ambient+key*l)+env*(.051+.31*fresnel)+key*pow(h,57.)*.29;
}`)

const afternoon=new Vector3(-.52,.31,-.853).normalize()

/** Rotor hub origin, +Z nose. Cable length is measured to the top of the hook block. */
export function createHelicopter(scene:Scene){
  const group=new Group()
  group.name='Rescue 07'
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const sun=uniform(afternoon.clone()),clock=uniform(0)
  material.colorNode=paint({p:positionWorld,eye:cameraPosition,c:attribute('color','vec3'),
    kind:attribute('coating','float'),sun,t:clock}) as Node<'vec3'>
  const body=new Mesh(airframe(),material),main=new Mesh(rotor(true),material)
  const tail=new Mesh(rotor(false),material),line=new Mesh(cable(),material),block=new Mesh(hook(),material)
  body.name='Airframe'
  main.name='Main rotor'
  tail.name='Tail rotor'
  line.name='Cable'
  block.name='Hook'
  tail.position.copy(tailHub)
  line.position.copy(hoist)
  group.add(body,main,tail,line,block)
  const shadow=aircraftShadow()
  function update(t:number,position:Vector3,heading:number,winchLength:number,light=afternoon){
    if(!Number.isFinite(t+position.x+position.y+position.z+heading+winchLength+light.lengthSq())||
      winchLength<0||light.lengthSq()===0)throw new RangeError('Invalid helicopter pose, cable length or sun')
    group.position.copy(position)
    group.rotation.y=heading
    const phase=t*Math.PI*2*278/60
    main.rotation.y=phase
    tail.rotation.set(phase*5.77,0,-Math.PI/2,'XYZ')
    line.visible=winchLength>0
    line.scale.y=winchLength||1
    block.position.copy(hoist)
    block.position.y-=winchLength
    sun.value.copy(light).normalize()
    clock.value=t
    shadow.update(position,heading,sun.value)
  }
  update(0,new Vector3(),0,0)
  scene.add(group)
  return {update,shadow:shadow.sample,dispose(){
    group.removeFromParent()
    for(const part of [body,main,tail,line,block])part.geometry.dispose()
    material.dispose()
  }}
}
