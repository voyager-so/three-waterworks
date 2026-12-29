import { DoubleSide, Mesh, MeshBasicNodeMaterial, type Node, type Scene,
  type StorageBufferAttribute, type WebGPURenderer } from 'three/webgpu'
import { attribute, cameraPosition, positionGeometry, positionWorld, storage, uint, uniform,
  varying, vec3, wgslFn } from 'three/tsl'
import { createRiverDebris } from '../src/river-debris'
import { marketSun,townSun } from './town-light'
import { cargoManifest, marketGoods } from './flotsam-model'

// Roll only after lifting off the street. Preserve a rigid hull during
// oscillation. Below the threshold the object follows the paving grade.
const transform=wgslFn(`fn cratePose(p:vec3f,id:f32,kind:f32,pose:vec4f,motion:vec4f,time:f32)->vec3f{
  let wet=saturate(motion.w);
  let rocking=wet*(.037+.039*saturate(abs(motion.z))+.036*saturate(length(motion.xy)*.29));
  let pitch=rocking*sin(3.47*time+id*2.75);
  let roll=rocking*sin(4.63*time+id*1.841);
  let sail=select(0.,wet*smoothstep(-.24,.28,p.z),kind>4.5);
  let height=p.y+sail*(.093+.12*sin(8.1*p.x-9.*time+id)+.09*cos(17.*p.z-13.*time));
  let xy=mat2x2f(cos(roll),sin(roll),-sin(roll),cos(roll))*vec2f(p.x,height);
  let yz=mat2x2f(cos(pitch),sin(pitch),-sin(pitch),cos(pitch))*vec2f(xy.y,p.z);
  let xz=mat2x2f(cos(pose.w),-sin(pose.w),sin(pose.w),cos(pose.w))*vec2f(xy.x,yz.y);
  return pose.xyz+vec3f(xz.x,yz.x-.04*xz.y*(1.-wet),xz.y);
}`)

const surface=wgslFn(`fn cratePaint(c:vec3f,q:vec3f,p:vec3f,v:vec3f,tag:vec2f,
    wet:f32,sun:vec3f,light:f32)->vec3f{
  let area=cross(dpdx(p),dpdy(p));
  let view=normalize(v-p);
  let n=area*sign(dot(area,view))*inverseSqrt(max(1e-24,dot(area,area)));
  let fruit=abs(tag.y-3.)<.25;
  let timber=tag.y<2.5;
  let wood=select(q.z,q.x,tag.y<1.5);
  let cut=dot(q,vec3f(.43,1.,.57))-wood*select(.57,.43,tag.y<1.5);
  let warp=sin(19.*wood+11.*cut+tag.x*7.31);
  let grain=sin(431.*cut+3.*warp+sin(61.*cut));
  let fade=1.-smoothstep(.003,.023,fwidth(cut));
  let tone=select(1.,.91+.057*warp+.107*grain*fade,timber);
  let glint=pow(saturate(dot(reflect(-view,n),sun)),42.);
  let shade=mix(.69,1.,smoothstep(.0,.33,q.y));
  let bounce=mix(vec3f(.23,.169,.13),vec3f(.49,.58,.68),.5+.5*n.y)*shade;
  let key=light*vec3f(2.26,1.48,.85)*saturate(dot(n,sun));
  let oil=select(.034,.46,fruit)+wet*.26;
  let color=c*tone*(bounce+key)*(1.-.18*wet)+light*glint*oil;
  let haze=1.-exp(-.009*max(0.,distance(v,p)-4.));
  return mix(color,vec3f(.72,.55,.408),haze);
}`)

const stamp=wgslFn(`fn crateGround(p:vec3f,pose:vec4f)->vec3f{
  let xz=mat2x2f(cos(pose.w),-sin(pose.w),sin(pose.w),cos(pose.w))*p.xz;
  return pose.xyz+vec3f(xz.x,.014-.04*xz.y,xz.y);
}`)
const falloff=wgslFn(`fn crateShade(p:vec2f,extent:vec2f,wet:f32,roundness:f32)->f32{
  let side=abs(p)-(extent-.15);
  let dist=mix(length(max(vec2f(0.),side)),max(0.,length(p)-.041),roundness);
  return .54*(1.-smoothstep(0.,.139,dist))*(1.-smoothstep(.32,.91,wet));
}`)

type Options=Omit<Parameters<typeof createRiverDebris>[1],'props'>
export function createFlotsam(scene:Scene,state:StorageBufferAttribute,
  sunAt:(p:Node<'vec3'>)=>Node<'float'>,options:Options,market=false){
  const manifest=cargoManifest(market)
  const flow=createRiverDebris(state,{...options,props:manifest})
  const geometry=marketGoods(manifest)
  const poses=storage(flow.poses,'vec4').toReadOnly()
  const velocities=storage(flow.motion,'vec4').toReadOnly()
  const time=uniform(0)
  const tag=attribute('cargo','vec2')
  const slot=uint(tag.x)
  const pose=poses.element(slot),motion=velocities.element(slot)
  const wet=varying(motion.w)
  const paint=new MeshBasicNodeMaterial({side:DoubleSide})
  paint.positionNode=transform({p:positionGeometry,id:tag.x,kind:tag.y,pose,motion,time}) as Node<'vec3'>
  paint.colorNode=surface({p:positionWorld,q:varying(positionGeometry),v:cameraPosition,c:attribute('color','vec3'),
    tag,wet,sun:uniform(market?marketSun:townSun),light:sunAt(positionWorld)}) as Node<'vec3'>
  const goods=new Mesh(geometry.cargo,paint)
  goods.name='Floating cargo'

  // Soft grounding before the water pass, so screen-space refraction
  // sees it. The stamp disappears as soon as the crate is picked up.
  const shade=new MeshBasicNodeMaterial({side:DoubleSide,transparent:true,depthWrite:false})
  shade.forceSinglePass=true
  shade.positionNode=stamp({p:positionGeometry,pose}) as Node<'vec3'>
  shade.opacityNode=falloff({p:varying(positionGeometry.xz),extent:varying(positionGeometry.xz.abs()),
    wet,roundness:tag.y}) as Node<'float'>
  shade.colorNode=vec3(.028,.018,.009)
  const shadow=new Mesh(geometry.shadow,shade)
  shadow.name='Cargo contact'
  shadow.renderOrder=-1001
  goods.frustumCulled=shadow.frustumCulled=false
  scene.add(goods,shadow)
  let disposed=false
  return {
    setSluice(left:number,right:number){flow.setSluice(left,right)},
    step(renderer:WebGPURenderer,dt:number){
      flow.step(renderer,dt)
      time.value+=dt
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const m of [goods,shadow]){
        m.removeFromParent()
        m.geometry.dispose()
        m.material.dispose()
      }
      flow.dispose()
    },
  }
}
