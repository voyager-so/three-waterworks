import {coveSun} from '../tidal-bed'
import {BufferGeometry,DoubleSide,Mesh,MeshBasicNodeMaterial,Vector3,type Node,type Texture} from 'three/webgpu'
import {cameraPosition,normalWorld,positionWorld,texture,uv,wgslFn} from 'three/tsl'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

const face=wgslFn(`fn shoreFace(p:vec3f,eye:vec3f,up:vec3f,st:vec2f,
    colorMap:texture_2d<f32>,relief:texture_2d<f32>,smp:sampler)->vec3f{
  let view=normalize(eye-p);
  let sun=normalize(vec3f(${coveSun.join(',')}));
  let base=textureSample(colorMap,smp,st).rgb;
  let bump=textureSample(relief,smp,st).xy*2.-1.;
  // Derive the tangent frame after bending the scan. The glTF atlas
  // starts at the top left and the supplied normals use OpenGL green.
  let a=cross(dpdy(p),up);
  let b=cross(up,dpdx(p));
  let t=a*dpdx(st.x)+b*dpdy(st.x);
  let s=a*dpdx(st.y)+b*dpdy(st.y);
  let inv=inverseSqrt(max(1.e-18,max(dot(t,t),dot(s,s))));
  let n=normalize(up+inv*(s*bump.y-t*bump.x)*1.35);
  let wet=1.-smoothstep(.15,.88,p.y+.38*(base.r-.15)+.14*bump.x);
  let rock=base*vec3f(1.28,1.31,1.53)*(1.-.54*wet);
  let sky=vec3f(.42,.49,.62)*(.68+.32*n.y);
  let key=vec3f(2.14,1.34,.73);
  let ray=reflect(-view,n);
  let fresnel=.033+.67*pow(1.-saturate(dot(view,n)),4.);
  let spec=sky*fresnel*smoothstep(-.2,.6,ray.y)+key*pow(saturate(dot(ray,sun)),97.);
  let bounce=(.57-.39*n.y)*vec3f(.071,.13,.14);
  let rim=pow(1.-saturate(dot(n,view)),4.)*smoothstep(.06,.8,n.y);
  let lit=rock*(sky+bounce+key*saturate(dot(n,sun)))+spec*wet*.43+rim*key*.093;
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

export function rockBatch(parts:BufferGeometry[],maps:Texture[],offset:number){
  const geometry=mergeGeometries(parts)
  geometry.computeVertexNormals()
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const colorMap=texture(maps[offset])
  material.colorNode=face({p:positionWorld,eye:cameraPosition,up:normalWorld,st:uv(),
    colorMap,relief:texture(maps[offset+1]),smp:colorMap}) as Node<'vec3'>
  return new Mesh(geometry,material)
}
