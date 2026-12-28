import {
  BufferAttribute,DynamicDrawUsage,Mesh,
  MeshBasicNodeMaterial,PlaneGeometry,type Node,type Scene,
} from 'three/webgpu'
import { attribute,cameraPosition,positionWorld,wgslFn } from 'three/tsl'
import { swashFront } from '../src/swash'
import { SUN } from '../src/waves'
import { coastFinish } from './assets-coast'
import { karst } from './assets-karst'
import { clearanceMap } from './assets-camera'

/** Wet sand retains a glossy film after the bore retreats. Filter out the
 * small ripples and individual grains before they alias into the distance.
 */
const sand=wgslFn(`fn shadeBeach(p:vec3f,eye:vec3f,front:vec2f)->vec3f {
  let view=normalize(eye-p);
  let sun=normalize(vec3f(${SUN.reef.join(',')}));
  let scale=max(length(dpdx(p.xz)),length(dpdy(p.xz)));
  let q=p.xz+vec2f(0.2*sin(p.z*1.4),0.07*cos(p.x*2.1));
  let ridges=dot(q,vec2f(1.3,30.))+sin(q.x*2.2)+.53*cos(q.x*5.3+q.y)
    +1.83*sin(1.42*q.y+.63*q.x)+.47*sin(3.2*q.y+.36*q.x);
  let ripples=sin(ridges)*(1.-smoothstep(.02,.115,scale));
  let variation=cos(.74*q.x+q.y)*sin(1.9*q.y)+.34*sin(5.*q.x+4.*q.y);
  let b=fract(floor(p.xzx*296.)*vec3f(.1071,.1417,.1141));
  let hash=b+dot(b,b.zxy+33.13);
  let salt=fract((hash.x+hash.y)*hash.z)-.5;
  let grain=salt*(1.-smoothstep(.002,.043,scale));
  let z=p.z+.041*variation+.038*grain;
  let limit=1.-smoothstep(19.,26.,abs(p.x));
  let film=(1.-smoothstep(front.x-.05,front.x+.6,z))*limit;
  let trail=(1.-smoothstep(front.y-.35,front.y+.28,z))*limit;
  let damp=1.-smoothstep(8.1,10.6,z+.22*variation);
  let darkness=max(damp*.67,max(film,trail*.88));
  let base=mix(vec3f(1.13,.834,.462),vec3f(.39,.246,.138),darkness);
  let band=dot(q,vec2f(6.52,7.2));
  let fine=variation*.052+ripples*(.021+.015*sin(band*.3))+grain*.29+.013*sin(band);
  let normal=normalize(vec3f(.023*variation+.044*grain,1.,-.16+.028*ripples+.05*grain));
  let fresnel=.036+.88*pow(1.-saturate(dot(normal,view)),5.);
  let ray=reflect(-view,normal);
  let sky=mix(vec3f(.72,1.06,1.22),vec3f(.077,.41,.78),smoothstep(0.,.77,ray.y));
  let lobe=pow(max(dot(ray,sun),0.),195.);
  let sheen=saturate(film*.92+trail*.56+damp*.18);
  let color=mix(base*(1.+fine),sky,sheen*fresnel)+sheen*lobe*2.7;
  return mix(color,vec3f(.57,.81,.95),smoothstep(38.,95.,length(p-eye)));
}`)

export function createBeach(scene:Scene){
  const cliff=coastFinish()
  const land=new Mesh(karst(),cliff.material)
  const n=600
  const ground=new PlaneGeometry(120,80,n,1).rotateX(-Math.PI/2).translate(0,0,20)
  const vertices=ground.attributes.position
  for(let i=0;i<vertices.count;i++)vertices.setY(i,.16*(vertices.getZ(i)-6))
  const fronts=new BufferAttribute(new Float32Array(vertices.count*2),2).setUsage(DynamicDrawUsage)
  ground.setAttribute('waterline',fronts)
  const material=new MeshBasicNodeMaterial()
  material.colorNode=sand({p:positionWorld,eye:cameraPosition,front:attribute('waterline','vec2')}) as Node<'vec3'>
  const beach=new Mesh(ground,material)
  beach.renderOrder=-1
  scene.add(land,beach)
  let last=NaN
  function update(t:number) {
    if(last===t)return
    last=t
    cliff.time.value=t
    // A short history sampled analytically keeps trail length independent of frame rate.
    for(let i=0;i<=n;i++){
      const x=vertices.getX(i)
      if(Math.abs(x)>26.2)continue
      const line=swashFront(x,t)
      const trail=Math.max(line,swashFront(x,t-.54),swashFront(x,t-1.08)-.22,swashFront(x,t-1.62)-.6)
      fronts.setXY(i,line,trail)
      fronts.setXY(i+n+1,line,trail)
    }
    fronts.needsUpdate=true
  }
  update(0)
  const groundClearance=clearanceMap(land.geometry)
  function cameraFloor(x:number,z:number){
    return Math.max(1.35,.16*(z-6)+.55,groundClearance(x,z))
  }
  return {update,cameraFloor,dispose(){
    for(const mesh of [land,beach]){
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }}
}
