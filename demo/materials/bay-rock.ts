import {coveSun} from '../tidal-bed'
import {BufferGeometry,DoubleSide,Mesh,MeshBasicNodeMaterial,Vector3,type Node,type Texture} from 'three/webgpu'
import {cameraPosition,normalWorld,positionWorld,texture,uv,wgslFn} from 'three/tsl'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

const face=(wash:boolean,bore:boolean)=>wgslFn(`fn shoreFace(p:vec3f,eye:vec3f,up:vec3f,st:vec2f,
    colorMap:texture_2d<f32>,relief:texture_2d<f32>,smp:sampler${wash?',mark:vec2f,t:f32':''}${bore?',level:f32':''})->vec3f{
  let view=normalize(eye-p);
  let sun=normalize(vec3f(${coveSun.join(',')}));
  let base=textureSample(colorMap,smp,st).rgb;
  let bump=textureSample(relief,smp,st).xy*2.-1.;
  // Derive the tangent frame after bending the scan. The glTF atlas
  // starts at the top left and the supplied normals use OpenGL green.
  let a=cross(dpdy(p),up);
  let b=cross(up,dpdx(p));
  let tangent=a*dpdx(st.x)+b*dpdy(st.x);
  let s=a*dpdx(st.y)+b*dpdy(st.y);
  let inv=inverseSqrt(max(1.e-18,max(dot(tangent,tangent),dot(s,s))));
  let n=normalize(up+inv*(s*bump.y-tangent*bump.x)*1.35);
  ${wash?`
  // Split a retreating sheet into threads tied to the stone. The
  // texture moves downhill inside each stream, leaving a darker stain.
  let grain=.38*(base.r-.15)+.073*bump.x;
  let wet=1.-smoothstep(-.19,.08,p.y+grain-mark.x);
  let lane=dot(p.xz,vec2f(.93,-.81))+.038*p.y+.092*base.r;
  let q=p.xz*.081+vec2f(lane*.15,.082*p.y+.088*t);
  let flow=textureSample(relief,smp,q).xy-.5;
  let stream=textureSample(colorMap,smp,p.xz*.069+vec2f(lane*.066,.014*p.y)).r;
  let weight=smoothstep(.046,.23,stream+.29*flow.y);
  let sheet=1.-smoothstep(-.21,.045,p.y-mark.y+grain+.32*(.62-weight));
  ${bore?`
  let exposed=smoothstep(.0,.095,p.y-level);
  // Project along the contour of each face so runs descend the slope.
  let along=p.xz+.023*sin(5.*p.y+p.zx*4.)+.027*base.r;
  let strands=sin(76.*along+2.4*sin(along*23.+.6*p.y)+.67*flow)+.41*sin(29.*along+flow);
  let axis=smoothstep(-.38,.38,abs(up.x)-abs(up.z));
  let thread=smoothstep(.67,1.19,mix(strands.x,strands.y,axis)+.31*flow.y);
  let bead=smoothstep(-.36,.85,sin(17.*p.y+21.*t+lane*13.)+flow.x);
  let fall=sheet*exposed*wet*(.14+.86*thread)*(.32+.68*bead)*(1.-.66*abs(up.y));
  `:`let fall=sheet*(.17+.83*weight)*(.6+.4*wet)*(.52+.48*smoothstep(-.68,.1,up.y));`}
  `:'let wet=1.-smoothstep(.15,.88,p.y+.38*(base.r-.15)+.14*bump.x);'}

  let rock=base*vec3f(1.28,1.31,1.53)*(1.-.54*wet);
  let sky=vec3f(.42,.49,.62)*(.68+.32*n.y);
  let key=vec3f(2.14,1.34,.73);
  let ray=reflect(-view,n);
  let fresnel=.033+.67*pow(1.-saturate(dot(view,n)),4.);
  let spec=sky*fresnel*smoothstep(-.2,.6,ray.y)+key*pow(saturate(dot(ray,sun)),97.);
  let bounce=(.57-.39*n.y)*vec3f(.071,.13,.14);
  let rim=pow(1.-saturate(dot(n,view)),4.)*smoothstep(.06,.8,n.y);
  let lit=rock*(sky+bounce+key*saturate(dot(n,sun)))+rim*key*.093
    ${bore?`+fall*(spec*.16+vec3f(.39,.29,.265)*(.43+1.36*abs(flow.x)+.78*fresnel));`
      :wash?`+spec*fall*.12+vec3f(.28,.32,.32)*fall*(.57+2.48*abs(flow.x)+1.23*fresnel);`:'+spec*wet*.43;'}
  let dist=length(eye-p);
  let fog=.0098*max(0.,dist-14.);
  let air=mix(vec3f(.5,.435,.44),vec3f(1.33,.835,.48),
    .42*pow(saturate(dot(-view,sun)),6.));
  return mix(lit,air,1.-exp(-fog));
}`)

export function shape(source:BufferGeometry,place:(point:Vector3)=>void){
  const geometry=source.clone(),p=geometry.attributes.position
  const point=new Vector3()
  for(let i=0;i<p.count;i++){
    point.fromBufferAttribute(p,i)
    place(point)
    p.setXYZ(i,point.x,point.y,point.z)
  }
  return geometry
}

export function rockBatch(parts:BufferGeometry[],maps:Texture[],offset:number,
    wash?:{mark:Node<'vec2'>;t:Node<'float'>;level?:Node<'float'>}){
  const geometry=mergeGeometries(parts)
  geometry.computeVertexNormals()
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const colorMap=texture(maps[offset])
  material.colorNode=face(!!wash,!!wash?.level)({...wash,p:positionWorld,eye:cameraPosition,up:normalWorld,st:uv(),
    colorMap,relief:texture(maps[offset+1]),smp:colorMap}) as Node<'vec3'>
  return new Mesh(geometry,material)
}
