import {panorama} from './panorama'
import { BackSide, Vector3, Euler, Matrix3, Matrix4, Mesh, MeshBasicNodeMaterial, SphereGeometry,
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
  let dusk=vec3f(.39,.33,.26)*pow(saturate(dot(d,normalize(vec3f(-.57,.03,-.82)))),4.);
  let horizon=vec3f(.45,.58,.73)+dusk;
  let light=normalize(vec3f(.24,.9,-.3));
  let matchLight=saturate(dot(d,light));
  return mix(horizon,vec3f(.042,.133,.257),smoothstep(-.07,.47,d.y))+
    vec3f(.39,.57,.81)*(pow(matchLight,18.)+4.*smoothstep(.9999,.99998,matchLight));
}
// Filter a continuous spread of wave directions before grazing
// footprints integrate several peaks into the same pixel.
fn shortSea(q:vec2f,foot:f32)->vec2f{
  let low=scud(q);
  let high=scud(q.yx+vec2f(12.75,18.3));
  return (vec2f(low,high)-.5)*(1.-smoothstep(.19,.82,foot));
}
`)

const coast=wgslFn(`fn roadstead(p:vec3f,eye:vec3f,deck:mat3x3f,t:f32,clouds:vec3f)->vec3f{
  let ray=deck*normalize(p-eye);
  let origin=deck*(eye-vec3f(0.,1.6,0.));
  let sky=lateSky(ray);
  let q=ray.xz/max(.087,ray.y+.11)+vec2f(.014*t,.007*t);
  let cloud=.57*scud(q*1.78)+.27*scud(q*3.61)+.13*scud(q*8.1)+.03*scud(q*17.);
  let scudding=mix(sky,sky*.24+vec3f(.009,.018,.027),smoothstep(.47,.78,cloud)*smoothstep(.01,.14,ray.y));
  let ceiling=mix(scudding,clouds,.81);
  let angle=atan2(ray.x,ray.z);
  let island=abs(ray.z)*.048*smoothstep(.1,.37,abs(ray.x))*(.27+.5*scud(vec2f(8.*angle,1.))+
    .19*scud(vec2f(34.*angle,1.))+.07*scud(vec2f(110.*angle,7.))+.046*scud(vec2f(292.*angle,7.)));
  let bay=mix(vec3f(.118,.159,.197),ceiling,.58-.36*smoothstep(0.,.027,ray.y));
  let hill=mix(bay,ceiling,smoothstep(island-.0015,island+.0015,ray.y));
  let sight=clamp((origin.y+4.6+.37*sin(t*1.71))/max(.005,-ray.y),1.,920.);
  let edge=origin.xz+sight*ray.xz+vec2f(.87,5.4)*t;
  let dx=dpdx(edge);
  let dy=dpdy(edge);
  let footprint=max(length(dx),length(dy));
  let swell=shortSea(edge*.086,.086*footprint);
  let warp=edge+2.27*swell;
  let gust=shortSea(warp*.28+vec2f(.49,-.47)*t,.28*footprint);
  let flow=warp+.86*gust;
  let chop=shortSea(flow*.87-.39*t,.87*footprint);
  let capillary=shortSea(flow*3.52-.92*t,3.52*footprint);
  let a=.157*swell+.217*gust+.27*chop+.24*capillary;
  let n=normalize(vec3f(-a.x,1.,-a.y));
  let r=reflect(ray,n);
  let skyWeight=.042+.71*pow(1.-saturate(dot(-ray,n)),4.);
  let deep=mix(vec3f(.024,.069,.101),lateSky(r)*.72,skyWeight);
  let sea=mix(deep,vec3f(.122,.19,.25)+sky*.17,.89*smoothstep(53.,392.,sight));
  return mix(sea,hill,smoothstep(-.0015,0.,ray.y));
}`,[horizon])

/** The distant water is a shaded background plane. It never feeds forces
 * back to the ship. The balance tank is the only simulated fluid here. */
export function createRoadstead(scene:Scene,high=false){
  const sky=panorama('overcast',new Vector3(.24,.9,-.3),[.31,.37,.41],high)
  const time=uniform(0),deck=uniform(new Matrix3())
  const material=new MeshBasicNodeMaterial({side:BackSide,depthWrite:false})
  const ray=deck.mul(positionWorld.sub(cameraPosition).normalize())
  material.colorNode=coast({p:positionWorld,eye:cameraPosition,deck,t:time,clouds:sky?.environment(ray)??uniform(new Vector3(.38,.52,.66))}) as Node<'vec3'>
  const globe=new Mesh(new SphereGeometry(410,36,18),material)
  globe.name='Blue hour at anchor'
  globe.renderOrder=-1000
  const rotation=new Euler(),matrix=new Matrix4()
  scene.add(globe)
  return {
    ready:sky?.ready,
    update(t:number,roll:number,pitch:number){
      sky?.update(t)
      time.value=t
      matrix.makeRotationFromEuler(rotation.set(pitch,0,roll,'XYZ'))
      deck.value.setFromMatrix4(matrix)
    },
    dispose(){sky?.dispose();globe.removeFromParent();globe.geometry.dispose();material.dispose()},
  }
}
