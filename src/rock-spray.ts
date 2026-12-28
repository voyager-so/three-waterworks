import {lightDroplets,type WaterLightingOptions} from './lighting.js'
import { type WebGPURenderer,
  BufferAttribute, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshBasicNodeMaterial, type Node, type Scene, type StorageBufferAttribute,
} from 'three/webgpu'
import { attribute, cameraWorldMatrix, positionGeometry, uv, varying, vec3, wgsl, wgslFn } from 'three/tsl'
import {createSlams} from './rock-contact.js'
import {SUN,type WaterStyle} from './waves.js'

// Each contact fans a sheet out along the tangent to the rock. Lateral
// variation follows a material coordinate shared with the airborne parcels.
function fan(){
  const xyz:number[]=[],corners:number[]=[],indices:number[]=[]
  const width=76,rows=8
  for(let j=0;j<=rows;j++)for(let i=0;i<=width;i++){
    const k=j*(width+1)+i
    xyz.push(2*i/width-1,j/rows,0)
    corners.push(0,0)
    if(i&&j)indices.push(k-width-2,k-width-1,k,k-width-2,k,k-1)
  }
  for(let i=0;i<480;i++){
    const k=xyz.length/3
    for(let c=0;c<4;c++){
      xyz.push(i,0,i<380?1:2)
      corners.push(c===1||c===2?1:-1,c>=2?1:-1)
    }
    indices.push(k,k+1,k+2,k,k+2,k+3)
  }
  const geometry=new InstancedBufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(new Float32Array(xyz),3))
  geometry.setAttribute('uv',new BufferAttribute(new Float32Array(corners),2))
  geometry.setIndex(indices)
  geometry.instanceCount=0
  return geometry
}

const shape=wgsl(`
fn slamRand(id:f32)->vec4f{
  var q=fract((id+.5)*vec4f(.1231,.17369,.13787,.14987));
  q+=dot(q,q.wzxy+31.32);
  return fract((q.xxyz+q.yzzw)*q.zywx);
}
fn slamRim(u:f32,s:f32)->f32{
  let crest=.85+.12*cos(6.2*u+s)+.10*sin(19.*u+3.*s)+.09*cos(34.*u-s)+.04*sin(87.*u+7.*s);
  return crest*sqrt(saturate(1.-u*u));
}`)

const vertex=wgslFn(`
fn slamVertex(p:vec3f,corner:vec2f,site:vec4f,hit:vec4f,cam:mat4x4f)->vec4f{
  let t=site.w;
  let normal=hit.xy;
  let side=vec2f(normal.y,-normal.x);
  let force=hit.z;
  let seed=hit.w*6.283185;
  let sheet=p.z<.5;
  let mist=p.z>1.5;
  let hash=slamRand(p.x+seed*55.);
  let u=select(hash.x*2.-1.,p.x,sheet);
  let height=select(.62+.53*hash.y,p.y,sheet);
  let launch=select(.22*hash.w,.12*(1.-height),sheet);
  let age=max(0.,t-launch-.066*abs(u));
  let rim=slamRim(u,seed);
  let speed=(2.73+3.72*force)*rim;
  let vy=speed*(.66+.34*height);
  let fall=select(4.905,3.35,mist);
  let lift=age*(vy-fall*age);
  let drift=select(.32,1.92,mist)*age*age;
  // Fast sheets turn nearly upright at impact. Lower filaments
  // surge outwards and tear along different azimuths.
  let angle=1.16*u+.27*sin(4.7*u+seed);
  let launchSpeed=.81+force*(2.01-1.34*height)+.52*cos(11.*u+seed);
  let outward=.11+age*launchSpeed*cos(angle);
  let spread=u*(.67+.45*force)+age*(.57+2.23*force)*sin(angle);
  var xz=site.xz+side*spread+normal*outward+vec2f(.61,.79)*drift;
  var y=site.y+lift;
  var alpha=smoothstep(0.,.046,age)*(1.-smoothstep(1.35,1.79,t));
  var offset=vec3f(0.);
  if(sheet){
    // A continuous supply for the first fraction of a second. Thin into
    // streaks as the rim outruns the lower parcels, then give way to mist.
    y=mix(site.y-.54,y,height);
    xz+=normal*(.07*cos(18.*u-height*4.+seed)*height);
    let filament=.52+.24*sin(22.*u+seed)+.24*cos(51.*u+3.*height+seed);
    alpha*=smoothstep(0.,.24,rim)*(1.-smoothstep(.1+.135*filament,.325+.15*filament,t));
    alpha*=.23+.33*filament+.14*smoothstep(.84,1.,height);
  }else{
    let hazeWidth=(.11+.22*hash.z)*(.52+force)*(.74+age);
    let range=length(cam[3].xyz-vec3f(xz.x,y,xz.y));
    let radius=select(min(.005+.021*hash.z*hash.z,.0025*range),hazeWidth,mist);
    offset=cam[0].xyz*corner.x*radius+cam[1].xyz*corner.y*radius*select(1.+.18*abs(vy-9.81*age),1.,mist);
    let kick=age*(vec2f(hash.z,hash.w)-.5)*vec2f(2.55,3.7);
    xz+=side*kick.x+normal*kick.y;
    y-=age*.79*hash.z;
    alpha*=select(.77,.061,mist)*smoothstep(.02,.26,lift);
    alpha*=1.-smoothstep(.54+.45*hash.z,1.31+.3*hash.w,age);
  }
  return vec4f(vec3f(xz.x,y,xz.y)+offset,alpha);
}`,[shape])

const shade=wgslFn(`
fn slamShade(p:vec3f,corner:vec2f,alpha:f32)->vec4f{
  if(p.z>.5){
    let r=dot(corner,corner);
    let opacity=select(1.-smoothstep(.0,1.,sqrt(r)),pow(max(0.,1.-r),2.),p.z>1.5);
    return vec4f(vec3f(.58,.73,.8),alpha*opacity);
  }
  let q=p.xy*vec2f(33.,7.);
  let veins=.5+.5*cos(q.x+sin(q.y+q.x*.24)*1.4);
  let folds=.48+.21*cos(2.8*q.x+.64*q.y)+.19*sin(q.x*4.6+.85*q.y)+.12*sin(q.y*5.3);
  let ridge=smoothstep(.8,1.,p.y);
  let air=saturate(.12+.48*veins+.23*folds+.36*ridge);
  let tint=mix(vec3f(.24,.41,.48),vec3f(.93,1.04,1.13),air);
  return vec4f(tint,alpha*(.48+.52*air));
}`)

/** Optional rock-impact draw. Borrows the coastal field's CPU distance map.
 * The shader uses world coordinates and requires an identity transform. */
export interface RockSprayOptions {style?:WaterStyle;swellScale?:number;lighting?:WaterLightingOptions}

export function createRockSpray(scene:Scene,sdf:StorageBufferAttribute,{style='reef',swellScale=1,lighting}:RockSprayOptions={}){
  const events=createSlams(sdf,{style,swellScale})
  const geometry=fan()
  const attr=()=>new InstancedBufferAttribute(new Float32Array(24*4),4).setUsage(DynamicDrawUsage)
  const site=attr(),hit=attr()
  geometry.setAttribute('siteAge',site)
  geometry.setAttribute('slam',hit)
  const material=new MeshBasicNodeMaterial({transparent:true,side:DoubleSide,depthWrite:false})
  material.forceSinglePass=true
  const v=vertex(positionGeometry,uv(),attribute('siteAge','vec4'),attribute('slam','vec4'),cameraWorldMatrix) as Node<'vec4'>
  material.positionNode=v.xyz
  const c=shade(varying(positionGeometry),uv(),varying(v.w)) as Node<'vec4'>
  material.colorNode=c.xyz
  lightDroplets(material,lighting,vec3(...SUN[style]).normalize(),vec3(style==='storm'?.21:1),style==='storm'?.6:.36)
  material.opacityNode=c.w
  const mesh=new Mesh(geometry,material)
  mesh.name='Windward rock impacts'
  mesh.frustumCulled=false
  mesh.visible=false
  mesh.renderOrder=3
  scene.add(mesh)
  let disposed=false,time=0
  return {
    mesh,
    get time(){return time},
    update(_renderer:WebGPURenderer,t:number,{enabled=true}:{enabled?:boolean}={}){
      if(disposed)throw Error('Rock spray disposed')
      if(!Number.isFinite(t))throw RangeError('Invalid spray time')
      time=t
      const list=events.sample(t)
      const count=enabled?Math.min(list.length,site.count):0
      for(let i=0;i<count;i++){
        const e=list[i]
        site.setXYZW(i,e.x,e.y,e.z,t-e.birth)
        hit.setXYZW(i,e.nx,e.nz,e.strength,e.seed)
      }
      if(count)site.needsUpdate=hit.needsUpdate=true
      mesh.visible=count>0
      geometry.instanceCount=count
    },
    dispose(){
      if(disposed)return
      disposed=true
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
    },
  }
}
