import {Color,type Vector3,DataTexture,InstancedBufferAttribute,LinearFilter,LinearMipmapLinearFilter,RGFormat,SphereGeometry,InstancedMesh,MeshBasicNodeMaterial,Object3D,type Node,type Texture} from 'three/webgpu'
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
// Route an initially uniform film downhill (-Z) through the gaps
// between pebbles. The second channel stores local discharge per width.
// A little infiltration limits the catchment length to about a metre.
export function drainage(data:Uint8Array,width:number,height:number){
  const flux=new Float32Array(width).fill(1),next=new Float32Array(width)
  for(let y=height-1;y>0;y--){
    next.fill(.013)
    for(let x=1;x<width-1;x++){
      const k=2*(x+y*width)+1,q=k-2*width
      const flow=flux[x]*.987
      const l=1/(8+data[q-2]),c=1/(8+data[q]),r=1/(8+data[q+2])
      const path=flow/(l*l+3*c*c+r*r)
      next[x-1]+=l*l*path
      next[x]+=3*c*c*path
      next[x+1]+=r*r*path
      data[k]=Math.min(255,flow*93)
    }
    flux.set(next)
  }
}

const gravel=(scan:boolean)=>wgslFn(`fn gravel(p:vec3f,n:vec3f,eye:vec3f,key:vec3f,h:f32,wet:f32,depth:f32,
    tint:vec3f,map:texture_2d<f32>,smp:sampler${scan?',st:vec2f,rock:texture_2d<f32>,linear:sampler':''})->vec3f{
  let grain=textureSample(map,smp,p.xz*3.1+p.y*1.23);
  let view=normalize(eye-p);
  let film=smoothstep(.03,.87,wet);
  let stone=${scan?'textureSample(rock,linear,st).rgb':'vec3f(.26,.19,.14)'};
  let albedo=mix(stone,vec3f(dot(stone,vec3f(.3,.6,.1))),.33)*mix(tint,vec3f(dot(tint,vec3f(.3,.6,.1))),.23);
  let ao=smoothstep(-.32,.67,h)*.76+.24;
  let light=vec3f(.25,.31,.35)*(.68+.32*n.y)+vec3f(2.02,1.81,1.49)*saturate(dot(n,key));
  let facets=normalize(n+vec3f(grain.x-.5,0.,grain.y-.5)*.27);
  let ray=reflect(-view,facets);
  let glint=pow(saturate(dot(ray,key)),254.);
  let sky=.014+.47*pow(1.-saturate(dot(view,n)),4.)*smoothstep(.12,.68,ray.y);
  return albedo*light*ao*(.63+.71*grain.r-.33*grain.b+.26*grain.a)*(1.-.42*film)+film*(1.-smoothstep(.01,.11,depth))*(.26*sky+1.64*glint);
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
    const tint=new Color(random()<.4?0xadb3ae:0xbfaa99).multiplyScalar(1.24+2.53*random()**1.76)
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
  // Sort the lag deposit by height. Finer grains settle below the berm.
  // Keep these stones out of the solver and seat their centres on the
  // same triangles as the drawn sand, including in shallow depressions.
  if(high){
    const minerals=[0xe1ba92,0xb8af99,0x73787b,0xc6c4bf,0x786c5a,0xe6dfc7,0xa17d61,0x6b7071]
    const slots=new Map<number,Stone[]>()
    const slot=(x:number,z:number)=>floor(x*6)+512*floor(z*6)
    function place(s:Stone){
      const k=slot(s.x,s.z)
      if(!slots.has(k))slots.set(k,[])
      slots.get(k)!.push(s)
    }
    for(const s of stones)place(s)
    const field=new Map<number,number>()
    function level(i:number,j:number){
      const k=i+512*j
      if(!field.has(k))field.set(k,bed(i/7,j/7))
      return field.get(k)!
    }
    for(let i=0;i<38500;i++){
      const x=random()*15-8
      const z=10.62-.009*x*x-.72*sin(.38*x)+(random()-.5)*5.9
      const u=floor(x*7),v=floor(z*7),a=x*7-u,b=z*7-v
      const y=level(u+1,v)*min(a,1-b)+level(u,v+1)*min(b,1-a)
        +(a+b<=1?level(u,v)*(1-a-b):level(u+1,v+1)*(a+b-1))
      if(y<-.31||y>.78)continue
      const stripe=y+.05*sin(x*3+z*.9)+.037*cos(x*4.7-z*3)
      const berm=max(0,1-abs(stripe-.33)/.39)
      const patch=.29*sin(1.63*x+.81*z)+.17*cos(2.3*z-.75*x)
      if(random()>.27+.64*berm+.56*patch)continue
      const r=(.014+.062*random()**2)*(.56+.83*berm)
      const k=slot(x,z)
      let clear=true
      for(let j=-1;j<=1&&clear;j++)for(let l=-1;l<=1;l++){
        const near=slots.get(k+j*512+l)
        if(near?.some(s=>(s.x-x)**2+(s.z-z)**2<(.74*(s.r+r))**2)){clear=false;break}
      }
      if(!clear)continue
      const w=r*(.56+.41*random()),h=w*(.46+.46*random())
      const tint=new Color(minerals[floor(random()*minerals.length)]).multiplyScalar(1.53+2.55*random())
      const s={x,y:y-.14*h,z,r,w,h,a:6.28*random(),tint}
      stones.push(s);place(s)
    }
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
  function draw(coast:ReturnType<typeof createCoast>,tile:Texture,sun:Vector3){
    const visible=stones.filter(s=>high||s.r>.052)
    const geometry=new SphereGeometry(1,high?8:6,high?4:3,0,Math.PI*2,0,Math.PI*.67)
    const p=geometry.attributes.position
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
      p.setXYZ(i,x*(1+.13*z),min(.83,y+.14*x+.12*x*z),z*(1+.09*y))
    }
    // The sun projects a longer shadow uphill. Bake the footprint
    // independently of the 14 cm ground lattice.
    const rate=high?88:44,width=high?2048:1024,height=width/2
    const data=new Uint8Array(width*height*2)
    for(let i=0;i<data.length;i+=2)data[i]=255
    const shadows=new DataTexture(data,width,height,RGFormat)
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
      const [u,v,patchU,patchV]=patches[floor(random()*patches.length)]
      uv.setXYZW(i,u/1024,v/1024,patchU/1024,patchV/1024)
      const cx=(x+11)*rate-.5,cz=(z-4)*rate-.5
      const reach=2.6*r*rate,c=cos(a),d=sin(a)
      const slope=max(.23,sun.y-.16*sun.z)
      const sx=-sun.x*h/slope,sz=-sun.z*h/slope
      const du=(sx*c-sz*d)/w,dv=(sx*d+sz*c)/r
      const length=1+du*du+dv*dv
      for(let j=Math.ceil(cz-reach);j<=cz+reach;j++)for(let k=Math.ceil(cx-reach);k<=cx+reach;k++){
        if(j<1||j>=height-1||k<1||k>=width-1)continue
        const dx=(k-cx)/rate,dz=(j-cz)/rate
        const f=((dx*c-dz*d)/w)**2+((dx*d+dz*c)/r)**2
        const l=2*(j*width+k)
        // A half ellipsoid casts the forward half of a stretched ellipse.
        const along=max(0,du*(dx*c-dz*d)/w+dv*(dx*d+dz*c)/r)
        const shade=f-along*along/length
        data[l]=min(data[l],31+89*f,60+195*min(1,max(0,(shade-.67)*2.2)))
        if(high)data[l+1]=max(data[l+1],min(255,4400*h*sqrt(max(0,1-f))))
      }
    })
    if(high)drainage(data,width,height)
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
