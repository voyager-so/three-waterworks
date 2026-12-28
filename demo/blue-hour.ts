import { BackSide, Euler, Matrix3, Matrix4, Mesh, MeshBasicNodeMaterial, SphereGeometry,
  type Node, type Scene } from 'three/webgpu'
import { cameraPosition, positionWorld, uniform, wgsl, wgslFn } from 'three/tsl'

const horizon=wgsl(`
fn roadsteadHash(p:vec2f)->f32{
  var a=fract(p.xyy*vec3f(.1031,.1099,.1177));
  a+=dot(a,a.yzx+31.2);
  return fract((a.x+a.y)*a.z);
}
fn scud(p:vec2f)->f32{
  let i=floor(p);
  let x=fract(p);
  let f=x*x*(3.-2.*x);
  return mix(mix(roadsteadHash(i),roadsteadHash(i+vec2f(1.,0.)),f.x),
    mix(roadsteadHash(i+vec2f(0.,1.)),roadsteadHash(i+1.),f.x),f.y);
}
fn lateSky(d:vec3f)->vec3f{
  let dusk=vec3f(.83,.25,.107)*pow(saturate(dot(d,normalize(vec3f(-.57,.03,-.82)))),4.);
  let horizon=vec3f(.217,.31,.479)+dusk;
  let light=normalize(vec3f(.24,.9,-.3));
  let matchLight=saturate(dot(d,light));
  return mix(horizon,vec3f(.017,.054,.127),smoothstep(-.07,.47,d.y))+
    vec3f(.39,.57,.81)*(pow(matchLight,18.)+4.*smoothstep(.9999,.99998,matchLight));
}
// Filter each wave along its own heading. A grazing pixel can span
// metres in range while still resolving much narrower cross-wind detail.
fn chop(p:vec2f,t:f32,dir:vec2f,k:f32,dx:vec2f,dy:vec2f)->vec2f{
  let a=dot(p,dir)*k-sqrt(9.81*k)*t;
  let foot=k*length(vec2f(dot(dir,dx),dot(dir,dy)));
  let w=1.-smoothstep(.52,2.58,foot);
  return dir*w*(cos(a)+.24*cos(2.*a)*w);
}
`)

const coast=wgslFn(`fn roadstead(p:vec3f,eye:vec3f,deck:mat3x3f,t:f32)->vec3f{
  let ray=deck*normalize(p-eye);
  let origin=deck*(eye-vec3f(0.,1.6,0.));
  let sky=lateSky(ray);
  let q=ray.xz/max(.087,ray.y+.11)+vec2f(.014*t,.007*t);
  let cloud=.57*scud(q*1.78)+.27*scud(q*3.61)+.13*scud(q*8.1)+.03*scud(q*17.);
  let ceiling=mix(sky,sky*.24+vec3f(.009,.018,.027),smoothstep(.47,.78,cloud)*smoothstep(.01,.14,ray.y));
  let angle=atan2(ray.x,ray.z);
  let island=abs(ray.z)*.04*smoothstep(.1,.37,abs(ray.x))*(.27+.5*scud(vec2f(8.*angle,1.))+.23*scud(vec2f(34.*angle,1.)));
  let hill=mix(vec3f(.041,.061,.104),ceiling,smoothstep(island-.0015,island+.0015,ray.y));
  let u=angle*275.;
  let lamp=roadsteadHash(vec2f(floor(u),3.));
  let track=fract(u)-.5;
  let point=vec2f(track,245.*(ray.y-island*.21));
  let beacon=vec3f(3.6,1.42,.39)*smoothstep(.84,.95,lamp)*exp(-8.*dot(point,point));
  let sight=clamp((origin.y+4.6+.37*sin(t*1.71))/max(.005,-ray.y),1.,920.);
  let edge=origin.xz+sight*ray.xz+vec2f(.87,5.4)*t;
  let dx=dpdx(edge);
  let dy=dpdy(edge);
  let footprint=max(length(dx),length(dy));
  let warp=vec2f(scud(edge*.16+.075*t),scud(edge*.135-.071*t+11.8))-.5;
  let chopZone=edge+3.6*warp*(1.-smoothstep(1.,12.,footprint));
  let gust=vec2f(scud(edge*.76+.43*t),scud(edge*.87-.24*t+4.1))-.5;
  let capillary=vec2f(scud(edge*3.41+t*.72),scud(edge*4.31-.33*t+7.4))-.5;
  let broken=chopZone+.45*gust*(1.-smoothstep(.3,2.1,footprint));
  let a=.055*chop(chopZone,t,vec2f(.8,.6),.32,dx,dy)+
        .054*chop(chopZone,t,vec2f(-.6,.8),.79,dx,dy)+
        .058*chop(broken,t,vec2f(.28,.96),2.3,dx,dy)+
        .046*chop(broken,t,vec2f(.96,.28),5.16,dx,dy)+
        .033*chop(broken,t,vec2f(.912,-.41),1.39,dx,dy)+
        .041*chop(broken,t,vec2f(-.97,.24),8.51,dx,dy)+
        .116*gust*(1.-smoothstep(.39,2.,footprint))+
        .18*capillary*(1.-smoothstep(.084,.38,footprint));
  let n=normalize(vec3f(-a.x,1.,-a.y));
  let r=reflect(ray,n);
  let skyWeight=.042+.88*pow(1.-saturate(dot(-ray,n)),5.);
  let deep=mix(vec3f(.004,.023,.049),lateSky(r)*.49,skyWeight);
  let sea=mix(deep,vec3f(.096,.12,.177)+sky*.1,smoothstep(46.,375.,sight));
  return mix(sea,hill+beacon,smoothstep(-.0015,0.,ray.y));
}`,[horizon])

/** The distant water is a shaded background plane. It never feeds forces
 * back to the ship. The balance tank is the only simulated fluid here. */
export function createRoadstead(scene:Scene){
  const time=uniform(0),deck=uniform(new Matrix3())
  const material=new MeshBasicNodeMaterial({side:BackSide,depthWrite:false})
  material.colorNode=coast({p:positionWorld,eye:cameraPosition,deck,t:time}) as Node<'vec3'>
  const globe=new Mesh(new SphereGeometry(410,36,18),material)
  globe.name='Blue hour at anchor'
  globe.renderOrder=-1000
  const rotation=new Euler(),matrix=new Matrix4()
  scene.add(globe)
  return {
    update(t:number,roll:number,pitch:number){
      time.value=t
      matrix.makeRotationFromEuler(rotation.set(pitch,0,roll,'XYZ'))
      deck.value.setFromMatrix4(matrix)
    },
    dispose(){globe.removeFromParent();globe.geometry.dispose();material.dispose()},
  }
}
