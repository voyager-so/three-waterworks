import {Color,DataTexture,InstancedBufferAttribute,LinearFilter,LinearMipmapLinearFilter,RedFormat,SphereGeometry,InstancedMesh,MeshBasicNodeMaterial,Object3D,type Node,type Texture} from 'three/webgpu'
import {attribute,cameraPosition,normalWorld,positionGeometry,positionWorld,texture,varying,wgslFn} from 'three/tsl'
import type {createCoast} from '../src'

const {abs,min,max,sin,cos,floor,sqrt}=Math
// Inscribed patches in the 1K dry_river_pebbles scan. The long axis
// runs along local Z. Keep neighbouring grains out of the rounded sides.
const patches=[
  [443,210,30,40],[375,336,40,65],[176,209,19,43],[313,224,19,60],
  [995,452,28,38],[692,205,32,51],[556,714,39,42],[705,916,32,44],
  [164,606,35,65],[910,841,40,51],[640,801,17,29],[747,112,25,41],
]
const gravel=(scan:boolean)=>wgslFn(`fn gravel(p:vec3f,n:vec3f,eye:vec3f,key:vec3f,h:f32,wet:f32,depth:f32,
    tint:vec3f,map:texture_2d<f32>,smp:sampler${scan?',st:vec2f,rock:texture_2d<f32>,linear:sampler':''})->vec3f{
  let grain=textureSample(map,smp,p.xz*3.1+p.y*1.23);
  let view=normalize(eye-p);
  let film=smoothstep(.03,.87,wet);
  let stone=${scan?'textureSample(rock,linear,st).rgb':'vec3f(.26,.19,.14)'};
  let albedo=mix(stone,vec3f(dot(stone,vec3f(.3,.6,.1))),.47)*tint;
  let ao=smoothstep(-.32,.67,h)*.76+.24;
  let light=vec3f(.37,.45,.59)*(.68+.32*n.y)+vec3f(1.31,1.16,.97)*saturate(dot(n,key));
  let facets=normalize(n+vec3f(grain.x-.5,0.,grain.y-.5)*.43);
  let ray=reflect(-view,facets);
  let glint=pow(saturate(dot(ray,key)),134.);
  let sky=.014+.47*pow(1.-saturate(dot(view,n)),4.)*smoothstep(.12,.68,ray.y);
  return albedo*light*ao*(.63+.71*grain.r-.33*grain.b+.26*grain.a)*(1.-.42*film)+film*(1.-smoothstep(.01,.11,depth))*(.65*sky+.53*glint);
}`)

type Stone={x:number,y:number,z:number,r:number,w:number,h:number,a:number,tint:Color}
export function shingle(bed:(x:number,z:number)=>number,high:boolean){
  let seed=63633
  const random=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const stones:Stone[]=[]
  const cells=new Map<number,Stone[]>()
  function add(x:number,z:number,r:number){
    const y=bed(x,z)
    if(y<-.35||y>1.08||abs(y-bed(x+r,z))+abs(y-bed(x,z-r))>r*.63)return
    const w=r*(.52+.35*random()),h=w*(.37+.28*random()),a=6.28*random()
    const tint=new Color(random()<.4?0x9ab6c9:0xbfaa99).multiplyScalar(1.24+2.53*random()**1.76)
    const stone={x,y,z,r,w,h,a,tint}
    stones.push(stone)
    if(r<.07)return
    // Index the footprint only. Neither the terrain nor the solver gets
    // a continuous gravel sill across the gaps between the cobbles.
    for(let j=floor(2*(z-r));j<=floor(2*(z+r));j++)for(let i=floor(2*(x-r));i<=floor(2*(x+r));i++){
      const key=i+256*j
      if(!cells.has(key))cells.set(key,[])
      cells.get(key)!.push(stone)
    }
  }
  for(let i=0;i<2800;i++){
    const x=random()*22-10
    const z=10.95-.009*x*x-.72*sin(.38*x)+(random()-.5)*(2.7+4*random())+.41*cos(1.7*x)
    const inland=min(1,max(0,(bed(x,z)-.13)/.64))
    const patch=.28*sin(1.63*x+.81*z)+.17*cos(2.3*z-.75*x)
    if(random()>.66+patch-.46*inland)continue
    add(x,z,(.028+.117*random()**3)*(1-.63*inland))
  }
  for(const [cx,cz,r] of [[-8,10,.29],[-10,11,.41],[7,10,.21],[9,9,.32],[2,13,.081],[-6,9,.14]]){
    for(let i=0;i<48;i++)add(cx+(random()-.5)*4,cz+(random()-.5)*2.7,.026+r*random()**4)
  }
  // The smaller lag deposit follows the same bars into the shallows.
  // Wave sorting leaves the largest grains low on the beach. These
  // subgrid inclusions never block a full 20 cm hydraulic cell.
  if(high)for(let i=0;i<17500;i++){
    const x=random()*22-10
    const z=9.82-.009*x*x-.72*sin(.38*x)+(random()-.5)*5.4
    const band=max(0,1-abs(bed(x,z)-.16)/.52)
    if(random()>.24+.58*band+.18*sin(x*2.3+z)+.16*cos(z*4-x))continue
    add(x,z,(.02+.048*random()**2)*(.63+.37*band))
  }
  function height(x:number,z:number){
    let level=bed(x,z)
    const near=cells.get(floor(2*x)+256*floor(2*z))
    if(near)for(const s of near){
      const u=x-s.x,v=z-s.z,c=cos(s.a),d=sin(s.a)
      const inside=1-((u*c-v*d)/s.w)**2-((v*c+u*d)/s.r)**2
      if(inside>0)level=max(level,s.y+s.h*sqrt(inside))
    }
    return level
  }
  function draw(coast:ReturnType<typeof createCoast>,tile:Texture){
    const visible=stones.filter(s=>high||s.r>.052)
    const geometry=new SphereGeometry(1,high?8:6,high?4:3,0,Math.PI*2,0,Math.PI*.67)
    const p=geometry.attributes.position
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
      p.setXYZ(i,x*(1+.13*z),min(.83,y+.14*x+.12*x*z),z*(1+.09*y))
    }
    // Ground vertices are 14 cm apart. Bake contact shadows at 2 cm
    // instead so a small pebble darkens only its own footprint.
    const width=1024,height=512,data=new Uint8Array(width*height).fill(255)
    const shadows=new DataTexture(data,width,height,RedFormat)
    shadows.minFilter=LinearMipmapLinearFilter
    shadows.magFilter=LinearFilter
    shadows.generateMipmaps=true
    shadows.needsUpdate=true
    const uv=new InstancedBufferAttribute(new Float32Array(4*visible.length),4)
    const colors=new InstancedBufferAttribute(new Float32Array(3*visible.length),3)
    geometry.setAttribute('stonePatch',uv)
    geometry.setAttribute('stoneTint',colors)
    const material=new MeshBasicNodeMaterial()
    const map=texture(tile)
    const inputs={tint:attribute('stoneTint','vec3'),map,smp:map,p:positionWorld,n:normalWorld,eye:cameraPosition,key:coast.sun,
      h:varying(positionGeometry.y),wet:varying(coast.wetnessAt(positionWorld.xz)),
      depth:varying(coast.depthAt(positionWorld.xz))}
    material.colorNode=gravel(false)(inputs) as Node<'vec3'>
    const mesh=new InstancedMesh(geometry,material,visible.length),pose=new Object3D()
    visible.forEach(({x,y,z,r,w,h,a,tint},i)=>{
      pose.position.set(x,y,z)
      pose.rotation.y=a
      pose.scale.set(w,h,r)
      pose.updateMatrix()
      mesh.setMatrixAt(i,pose.matrix)
      colors.setXYZ(i,tint.r,tint.g,tint.b)
      const [u,v,du,dv]=patches[floor(random()*patches.length)]
      uv.setXYZW(i,u/1024,v/1024,du/1024,dv/1024)
      const cx=(x+11)*44-.5,cz=(z-4)*44-.5
      const reach=2*r*44,c=cos(a),d=sin(a)
      for(let j=Math.ceil(cz-reach);j<=cz+reach;j++)for(let k=Math.ceil(cx-reach);k<=cx+reach;k++){
        if(j<1||j>=height-1||k<1||k>=width-1)continue
        const dx=(k-cx)/44-.46*h,dz=(j-cz)/44-.24*h
        const f=((dx*c-dz*d)/w)**2+((dx*d+dz*c)/r)**2
        const l=j*width+k
        data[l]=min(data[l],52+78*f)
      }
    })
    function scan(surface:Texture){
      const patch=attribute('stonePatch','vec4'),rock=texture(surface)
      const st=varying(patch.xy.add(patch.zw.mul(positionGeometry.zx)))
      const next=new MeshBasicNodeMaterial()
      next.colorNode=gravel(true)({...inputs,st,rock,linear:rock}) as Node<'vec3'>
      mesh.material=next
      material.dispose()
    }
    return {mesh,scan,shadows}
  }
  return {height,draw,rocks:stones.filter(s=>s.r>.22).map(({x,z,r})=>({x,z,radius:r}))}
}
