import { DoubleSide, Group, Mesh, RingGeometry, MeshBasicNodeMaterial, Vector3, type Node, type Scene } from 'three/webgpu'
import { attribute, cameraPosition, normalWorld, positionGeometry, positionWorld, uniform, vec3, wgslFn } from 'three/tsl'
import { airframe, cable, hoist, hook, rotor, tailHub } from './helicopter-model'
import { aircraftShadow } from './helicopter-shadow'

const paint=wgslFn(`fn rescueCoat(p:vec3f,q:vec3f,coat:vec3f,eye:vec3f,c:vec3f,kind:f32,sun:vec3f,t:f32,cloud:vec3f)->vec3f{
  let a=coat;
  let v=normalize(eye-p);
  let n=a*inverseSqrt(max(1e-24,dot(a,a)))*sign(dot(a,v));
  let r=reflect(-v,n);
  let nv=saturate(dot(v,n));
  let l=saturate(dot(sun,n));
  let h=saturate(dot(r,sun));
  let dusk=1.-smoothstep(.09,.55,sun.y);
  let key=mix(vec3f(2.65,2.11,1.61),vec3f(2.25,.93,.41),dusk);
  let ambient=mix(vec3f(.076,.117,.159),vec3f(.39,.54,.77),n.y*.5+.5);
  let sky=mix(vec3f(1.09,1.12,1.19),vec3f(.112,.285,.56),sqrt(saturate(r.y*1.3)));
  let ocean=mix(vec3f(.025,.073,.089),vec3f(.35,.49,.51),pow(saturate(1.+r.y),7.));
  let dome=select(sky,mix(sky,cloud,.79),cloud.x>=0.);
  let env=mix(ocean,dome,smoothstep(-.023,.019,r.y))+key*(.41*pow(h,16.)+4.*pow(h,162.));
  let fresnel=pow(1.-nv,4.);
  let id=i32(round(kind));
  if(id==1){
    let stripe=sin(13.*r.x+7.*r.z+2.*sin(9.*r.y));
    let ceiling=smoothstep(.08,.53,r.y+.18*stripe);
    return c*.47+env*(.042+.29*fresnel+.093*ceiling)+key*pow(h,520.);
  }
  if(id==2){return c*(.48*ambient+.35*key*l+env*.77);}
  if(id==3){return c*(ambient+key*l)+env*.027;}
  if(id==4){return c*13.;}
  if(id==5||id==6){return c*3.8;}
  if(id>=7){
    let phase=fract(t*.87);
    let pulse=select(phase<.115,abs(phase-.5)<.034||abs(phase-.652)<.031,id==8);
    return c*select(.42,14.,pulse);
  }
  if(abs(q.x)<.81 && q.z>1.38 && q.z<2.61 && q.y< -1.21 && q.y> -2.59){
    return c*(.59*ambient+.13*key*l)+env*.019;
  }
  let st=vec2f(q.z+.046*q.x,q.y+.061*q.x);
  let panel=abs(fract(st*vec2f(1.26,1.78)+.5)-.5);
  let aa=min(.1,length(fwidth(st)));
  let joint=1.-smoothstep(.002,.01+.59*aa,min(panel.x,panel.y));
  let stud=length(vec2f(panel.x-.031,.066*(fract(st.y*13.)-.5)));
  let rivet=1.-smoothstep(.004,.008+.31*aa,stud);
  let soot=smoothstep(1.59,3.62,-q.z)*(1.-smoothstep(3.1,6.32,-q.z));
  let wear=1.-.28*joint-.21*soot+.061*sin(103.*q.y+sin(37.*st.x));
  let paint=c*wear*(ambient*.54+key*l*.57);
  let rim=vec3f(.47,.65,.84)*fresnel*saturate(n.y+.37);
  return paint+env*(.026+.26*fresnel)+key*pow(h,92.)*.41+rim+.061*rivet;
}`)

const windscreen=wgslFn(`fn windscreen(p:vec3f,q:vec3f,n:vec3f,eye:vec3f,cloud:vec3f)->vec4f{
  let incident=normalize(p-eye);
  let r=reflect(incident,n);
  let fresnel=.043+.947*pow(1.-saturate(abs(dot(n,incident))),5.);
  let reflection=mix(vec3f(.024,.053,.078),cloud,smoothstep(-.11,.012,r.y));
  let tint=vec3f(.008,.029,.048);
  let skyward=smoothstep(-1.6,-.94,q.y);
  let alpha=mix(.47+.27*skyward,.99,fresnel);
  let image=mix(tint,reflection,.21+fresnel*.79);
  return vec4f(image,alpha);
}`)

// Integrate blade occupancy over the swept angle of a 1/60 s shutter.
// The hub and pitch links are still opaque, with actual rotation.
const exposure=wgslFn(`fn rotorExposure(q:vec3f,tail:f32)->vec4f{
  let radius=length(q.xy);
  let n=mix(5.,4.,tail);
  let angle=atan2(q.y,q.x)+.04*smoothstep(.85,1.,radius);
  let a=abs(fract(angle*n/6.283185+.5)-.5)*6.283185/n;
  let halfChord=.028/max(.11,radius);
  let sweep=.243*mix(1.,5.77,tail);
  let covered=clamp(sweep+halfChord-a,0.,2.*halfChord)/(2.*sweep);
  let visible=mix(covered,halfChord*n/3.14159,tail);
  let tip=smoothstep(.914,.923,radius)-smoothstep(.961,.969,radius)+smoothstep(.975,.98,radius);
  let edge=exp(-83.*abs(radius-.91));
  let color=mix(vec3f(.014,.023,.032),vec3f(1.,.52,.056),tip)+vec3f(.72,.79,.93)*edge;
  return vec4f(color,saturate(visible*1.29));
}`)
function streaks(tail:boolean){
  const geometry=new RingGeometry(.126,1,128,5)
  const material=new MeshBasicNodeMaterial({side:DoubleSide,transparent:true,depthWrite:false})
  material.forceSinglePass=true
  material.fragmentNode=exposure({q:positionGeometry,tail:Number(tail)}) as Node<'vec4'>
  material.positionNode=positionGeometry.add(vec3(0,0,positionGeometry.xy.length().sub(.126).mul(.047)))
  const disc=new Mesh(geometry,material)
  disc.rotation.x=-Math.PI/2
  disc.scale.setScalar(tail?1.2:6.7)
  return disc
}

const afternoon=new Vector3(-.52,.31,-.853).normalize()

/** Rotor hub origin, +Z nose. Cable length is measured to the top of the hook block. */
export function createHelicopter(scene:Scene,blur=false,environment?:(ray:Node<'vec3'>)=>Node<'vec3'>){
  const group=new Group()
  group.name='Rescue 07'
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const sun=uniform(afternoon.clone()),clock=uniform(0)
  const ray=positionWorld.sub(cameraPosition).normalize().reflect(normalWorld)
  const cloud=environment?.(ray)
  material.colorNode=paint({p:positionWorld,q:positionGeometry,coat:normalWorld,eye:cameraPosition,c:attribute('color','vec3'),
    kind:attribute('coating','float'),sun,t:clock,cloud:cloud??vec3(-1)}) as Node<'vec3'>
  const shell=airframe(blur)
  const body=new Mesh(shell.body,material),main=new Mesh(rotor(true,blur),material)
  const glass=shell.canopy?new MeshBasicNodeMaterial({side:DoubleSide,transparent:true,depthWrite:false}):undefined
  if(shell.canopy&&glass){
    glass.fragmentNode=windscreen({p:positionWorld,q:positionGeometry,n:normalWorld,eye:cameraPosition,
      cloud:cloud??vec3(.36,.49,.61)}) as Node<'vec4'>
    const pane=new Mesh(shell.canopy,glass)
    pane.name='Windscreen'
    group.add(pane)
  }
  const tail=new Mesh(rotor(false,blur),material),line=new Mesh(cable(),material),block=new Mesh(hook(),material)
  body.name='Airframe'
  main.name='Main rotor'
  tail.name='Tail rotor'
  line.name='Cable'
  block.name='Hook'
  tail.position.copy(tailHub)
  line.position.copy(hoist)
  group.add(body,main,tail,line,block)
  const trails=blur?[streaks(false),streaks(true)]:[]
  if(blur){main.add(trails[0]);tail.add(trails[1])}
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
    block.rotation.set(.12*Math.sin(t*3.1),.6*Math.sin(t*1.17),.15*Math.sin(2.41*t))
    sun.value.copy(light).normalize()
    clock.value=t
    shadow.update(position,heading,sun.value)
  }
  update(0,new Vector3(),0,0)
  scene.add(group)
  return {update,shadow:shadow.sample,dispose(){
    group.removeFromParent()
    for(const part of [body,main,tail,line,block])part.geometry.dispose()
    for(const m of trails){m.geometry.dispose();m.material.dispose()}
    shell.canopy?.dispose();glass?.dispose()
    material.dispose()
  }}
}
