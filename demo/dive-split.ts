import {saltPaint} from './vessel-paint'
import {BufferAttribute, PerspectiveCamera, Vector3, Vector4, type Mesh, type MeshBasicNodeMaterial, type Node, type Scene} from 'three/webgpu'
import {attribute, normalWorld, positionGeometry, positionWorld, wgslFn} from 'three/tsl'
import {ShellBatch} from './assets-geometry'
import {createTrawler} from './trawler'

type Height=(x:number,z:number)=>number

// The optical axis hits a mesh vertex, so the held shot remains centred
// even when the triangle on either side changes slope.
export function splitEye(t:number,height:Height,cross:boolean,swell=false){
  const lift=cross?.46*Math.sin((t-1)*Math.PI/2.5)**3:swell?.0009*Math.sin(t*1.26):0
  return {x:0,y:height(0,6)+lift,z:6.05}
}

type Flux=(p:Node<'vec3'>)=>Node<'float'>

// Extend the trawler's station-built bilge with a shaft, three pitched
// blades and a spade rudder. Share the hull batch and its disposal.
function fitKeel(boat:Mesh,flux:Flux){
  const b=new ShellBatch(),v=(y:number,z:number)=>new Vector3(0,y,z)
  b.rod(v(-.44,-1.2),v(-.61,-2.52),.105,0x422124,.061)
  b.rod(v(-.61,-2.52),v(-.64,-2.75),.063,0xe6a754,.041)
  for(let i=0;i<3;i++){
    const a=i*Math.PI*2/3+.18
    const point=(r:number,t:number,d:number)=>new Vector3(
      r*Math.sin(a)+t*Math.cos(a),r*Math.cos(a)-t*Math.sin(a)-.63,d-2.63)
    b.quad(point(.02,-.039,-.02),point(.2,-.044,-.061),point(.22,.079,.046),point(.04,.025,.015),0xe7ab5f)
  }
  b.rod(v(-.18,-2.9),v(-.82,-2.9),.038,0x37252a)
  b.quad(v(-.35,-2.88),v(-.82,-2.88),v(-.79,-3.2),v(-.39,-3.12),0x983121)
  const gear=b.build()
  const geometry=boat.geometry
  for(const name of ['position','normal','color']){
    const a=geometry.getAttribute(name),extra=gear.getAttribute(name)
    const array=new Float32Array(a.array.length+extra.array.length)
    array.set(a.array)
    array.set(extra.array,a.array.length)
    geometry.setAttribute(name,new BufferAttribute(array,3))
  }
  gear.dispose()
  const paint=boat.material as MeshBasicNodeMaterial
  saltPaint(paint,.76)
  const wet=wgslFn(`fn wetKeel(dry:vec3f,tint:vec3f,n:vec3f,q:vec3f,flux:f32)->vec3f{
    let side=1.-abs(n.y);
    let light=(.17+side*(.59+.63*flux))*(.64+.36*smoothstep(-.52,-.23,q.y));
    let red=mix(tint,vec3f(.265,.038,.012),.68);
    let finish=select(tint,red,q.y>-.55&&q.z> -2.85);
    let shade=.7+.3*smoothstep(-.45,.67,n.y);
    let hull=min(dry,vec3f(1.8))*shade;
    return mix(hull,finish*light,1.-smoothstep(-.05,.12,q.y));
  }`)
  paint.colorNode=wet(paint.colorNode!,attribute('color','vec3'),normalWorld,positionGeometry,flux(positionWorld)) as Node<'vec3'>
}

export function splitRig(scene:Scene,height:Height,cross:boolean,swell=false,flux?:Flux){
  const lens=new PerspectiveCamera()
  const vessel=createTrawler(scene)
  const {root}=vessel
  const hull=new Vector4(100,100,0,1)
  if(flux)fitKeel(root.getObjectByName('Trawler hull and gear') as Mesh,flux)
  // Daylight through smoked glass obscures the work lights.
  const windows=root.getObjectByName('Wheelhouse windows') as Mesh
  const panes=windows.material as MeshBasicNodeMaterial
  panes.opacity=.88
  panes.colorNode=(panes.colorNode as Node<'vec3'>).mul(.086)
  root.visible=false
  return {
    hull,
    eye:(t:number)=>splitEye(t,height,cross,swell),
    visible(active:boolean){root.visible=active;if(!active)hull.set(100,100,0,1)},
    place(source:PerspectiveCamera,t:number){
      const camera=lens.copy(source,false)
      camera.fov=Math.max(70,source.fov)
      camera.updateProjectionMatrix()
      const eye=splitEye(t,height,cross,swell)
      camera.position.set(eye.x,eye.y,eye.z)
      // Pitch carries most of the swell so the near plane keeps
      // intersecting the hull and reef on both halves of the cycle.
      camera.lookAt(eye.x,eye.y+(swell?1.19*Math.sin(1.26*t):0),0)
      const angle=-1.08+.16*Math.sin(.29*t)
      const x=.79*Math.cos(t*.38),z=-.18+.18*Math.sin(t*.53)
      const u=Math.sin(angle),v=Math.cos(angle)
      hull.set(x-.275*u,z-.275*v,1.925*u,1.925*v)
      const h=(a:number,b:number)=>height(x+a*u+b*v,z+a*v-b*u)
      const bow=h(2,0),stern=h(-2,0),port=h(0,.91),starboard=h(0,-.91)
      // Load the .55 m bilge to a .655 m draught at midships.
      root.position.set(x,(bow+stern+port+starboard)*.25-.105,z)
      root.rotation.set(Math.atan2(stern-bow,4),angle,Math.atan2(port-starboard,1.82),'YXZ')
      vessel.update(t)
      return camera
    },
    dispose:vessel.dispose,
  }
}
