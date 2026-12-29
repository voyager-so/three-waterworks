import {coveSun} from './tidal-bed'
import {
  BufferGeometry, DoubleSide, BufferAttribute, Mesh, MeshBasicNodeMaterial, Vector3,
  type Node, type Object3D,
} from 'three/webgpu'
import {attribute,cameraPosition,normalLocal,positionGeometry,positionWorld,texture3D,vec3,wgslFn} from 'three/tsl'
import {noiseVolume} from '../src/noise-volume'
import {SUN} from '../src/waves'
import {landscape,type Site} from './relief'

function geometryFor(site:Site,wide:boolean,detailed:boolean){
  const {positions,shelter,daylight,indices}=landscape(site,wide,detailed,directions[site])
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(positions,3))
  g.setAttribute('shelter',new BufferAttribute(shelter,1))
  g.setAttribute('daylight',new BufferAttribute(daylight,1))
  g.setIndex(new BufferAttribute(indices,1))
  g.computeVertexNormals()
  return g
}

const light=wgslFn(`fn reliefLight(q:vec3f,p:vec3f,eye:vec3f,normal:vec3f,shelter:f32,daylight:f32,
    sun:vec3f,key:vec3f,air:vec3f,atmos:vec3f,field:texture_3d<f32>,smp:sampler)->vec3f{
  let d=length(p-eye);
  let view=(p-eye)/max(.1,d);
  let footprint=length(fwidth(p));
  let dip=vec3f(q.x,q.y+.14*q.x-.19*q.z,q.z);
  let fold=textureSampleLevel(field,smp,.012*dip,0.);
  let strata=textureSampleLevel(field,smp,dip*vec3f(.065,.21,.079)+.19*fold.rgb,0.);
  let grit=textureSampleLevel(field,smp,dip*.31+.094*strata.rgb,0.);
  let detail=1.-smoothstep(.11,.53,footprint);
  let broken=.74*(strata.rgb-vec3f(.5,.5,.68))+.51*detail*(grit.gbr-vec3f(.5,.68,.5));
  let n=normalize(normal+broken);
  let cover=smoothstep(.26,.71,n.y+.75*(fold.g-.5)+.86*(strata.r-.5))*atmos.y*smoothstep(.5,4.,p.y);
  let stone=vec3f(.158,.147,.126)*(.52+.8*fold.r);
  let leaves=mix(vec3f(.023,.046,.031),vec3f(.118,.13,.039),smoothstep(.25,.69,fold.a));
  let base=mix(stone,leaves,cover)*(.43+.79*strata.b+.23*detail*(grit.b-.5));
  let ambient=vec3f(.33,.5,.83)*(.43+.57*n.y)*shelter*atmos.z;
  let lit=key*daylight*max(0.,dot(n,sun))*smoothstep(.18,.78,shelter);
  let rock=base*(ambient+lit)*mix(.54,1.,smoothstep(.0,1.73,p.y));
  let low=exp(-.099*max(p.y,0.));
  let forward=pow(saturate(dot(view,sun)),9.);
  let tau=d*atmos.x*(.71+.57*low+.21*forward)+.095*low;
  let mist=air*(.59+.37*low)+key*.093*forward;
  return mix(rock,mist,1.-exp(-tau));
}`)

// Extinction per metre, vegetation coverage and diffuse skylight.
const grades={
  race:[[.004,.92,1.06],[2.5,1.42,.64],[.36,.42,.53]],
  sunset:[[.0034,1,.92],[2.53,1.22,.49],[.61,.283,.186]],
  sail:[[.0033,1,1.1],[2.13,1.76,1.28],[.53,.692,.818]],
  reef:[[.0029,1,1.26],[2.72,2.51,2.26],[.42,.702,.85]],
  tide:[[.004,.68,1.03],[1.87,1.28,.71],[.76,.61,.56]],
  port:[[.0025,.93,.36],[.48,.64,.89],[.061,.099,.171]],
  beacon:[[.006,.35,.61],[.35,.43,.51],[.22,.28,.35]],
  passage:[[.0013,.64,.52],[1,1,1],[1,1,1]],
} as const
const directions={sail:[-.6,.42,-.48],port:[-.207,.114,-.978],tide:coveSun,
  race:SUN.sunset,reef:SUN.reef,sunset:SUN.sunset,passage:SUN.storm,beacon:[-.6,.32,-.73]} as const

// Roofline lights follow the contour just above high water. Space
// windows in metres along the circumference of the harbour, fading
// the smaller lights into a wider pool when they become subpixel.
const village=wgslFn(`fn village(p:vec3f)->vec3f{
  let a=atan2(p.x,-p.z);
  let band=sin(a*29.)+.56*sin(a*59.+.8)+.31*sin(a*137.);
  let street=vec2f(a*170.,p.y-2.4-.58*band)/vec2f(1.84,1.);
  let cell=floor(street);
  let hash=fract(vec3f(cell.xyx)*vec3f(.1211,.1933,.3141));
  let v=hash+dot(hash,hash.yzx+24.7);
  let rng=fract((v.xxy+v.yzz)*v.zyx);
  let near=length(p.xz);
  let coast=smoothstep(.48,1.37,band+.9*rng.x)*(1.-smoothstep(.48,2.3,abs(street.y)));
  let q=(fract(street)-.5+(rng.yz-.5)*.52)*vec2f(1.84,1.);
  let power=dot(q,q);
  let light=exp(-power*111.)+.12*exp(-power*15.);
  let color=mix(vec3f(1.,.395,.113),vec3f(.55,.76,1.),smoothstep(.77,.88,rng.y));
  return light*color*coast*(.07+1.8*pow(rng.z,3.))*exp(-near*.003);
}`)

export function createRanges(site:Site,wide=false,weather?:{sun:Node,key:Node,air:Node},detailed=true){
  const geometry=geometryFor(site,wide,detailed)
  const material=new MeshBasicNodeMaterial({side:DoubleSide,fog:false})
  const volume=noiseVolume(),field=texture3D(volume)
  const [atmos,key,air]=grades[site]
  material.colorNode=light({q:positionGeometry,p:positionWorld,eye:cameraPosition,
    normal:normalLocal,daylight:attribute('daylight','float'),shelter:attribute('shelter','float'),field,smp:field,
    atmos:vec3(...atmos),sun:weather?.sun??vec3(new Vector3(...directions[site]).normalize()),
    key:weather?.key??vec3(...key),air:weather?.air??vec3(...air)}) as Node<'vec3'>
  if(site==='port'&&detailed)material.colorNode=material.colorNode.add(village(positionWorld) as Node<'vec3'>)
  material.addEventListener('dispose',()=>volume.dispose())
  const mesh=new Mesh(geometry,material)
  mesh.name='Distant headlands'
  return mesh
}

export function addRanges(parent:Object3D,site:Site,wide=false,detailed=true){
  const mesh=createRanges(site,wide,undefined,detailed)
  parent.add(mesh)
  return ()=>{
    mesh.removeFromParent()
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
}
