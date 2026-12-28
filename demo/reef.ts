import {
  DataTexture, DoubleSide, RepeatWrapping, TextureLoader, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3 as V, type BufferGeometry, type Node, type Scene,
} from 'three/webgpu'
import { attribute, cameraPosition, positionGeometry, positionWorld, texture, wgsl, wgslFn } from 'three/tsl'
import { createShoal } from './shoal'
import { bed, garden } from './dive-garden'
import { Batch } from './assets-geometry'

const stoneURL=new URL('./assets/dive-stone.webp',import.meta.url).href
const reliefURL=new URL('./assets/dive-relief.webp',import.meta.url).href
const sandURL=new URL('./assets/dive-sand.webp',import.meta.url).href

const {sin,cos,abs,min,max}=Math
const tau=Math.PI*2
const v=(x:number,y:number,z:number)=>new V(x,y,z)
const offset=(p:V,x:number,y:number,z:number)=>v(p.x+x,p.y+y,p.z+z)
function random(seed:number){
  return ()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
}

const textureNoise=wgsl(`
fn reefNoise(p:vec2f)->f32{
  let cell=floor(p);
  let f=fract(p);
  let u=f*f*(3.-2.*f);
  let k=fract(dot(cell,vec2f(.11783,.4913))+vec4f(0.,.11783,.4913,.60913));
  let n=fract(k*(k+37.2)*46.7);
  return mix(mix(n.x,n.y,u.x),mix(n.z,n.w,u.x),u.y);
}
fn reefSun(n:vec3f,light:f32)->vec3f{
  let nl=saturate(dot(n,normalize(vec3f(-.60,.64,-.48))));
  let ambient=vec3f(.24,.45,.51)*(.74+.27*n.y);
  return ambient+vec3f(.96,1.,.89)*nl*(.28+1.29*light);
}
`)

const sandUV=wgslFn(`fn sandUV(p:vec3f)->vec2f{
  return p.xz*vec2f(.079,.092)+vec2f(.012*p.z,.021*p.x+.047*sin(.58*p.x+.36*p.z));
}`)
const bottom=wgslFn(`fn rippleSand(p:vec3f,light:f32,ripple:vec3f)->vec3f {
  let d=abs(p.x-.54*sin(.52*p.z));
  let large=reefNoise(p.xz*.67);
  let drift=reefNoise(p.xz*2.6);
  let grit=reefNoise(p.xz*18.7);
  let fine=.26+.18*large+.17*drift+.21*grit+.84*ripple.z;
  let sand=mix(vec3f(.81,.688,.46),vec3f(.124,.176,.088),smoothstep(3.2,5.6,d+large+.45*grit));
  let n=normalize(vec3f(1.88*(ripple.x-.5),1.,1.88*(.5-ripple.y)));
  return sand*fine*reefSun(n,.81*light)*(1.-.58*smoothstep(2.66,5.,d+.86*drift));
}`,[textureNoise])

const rockUV=wgslFn(`fn rockUV(q:vec3f)->vec2f{return vec2f(q.x,(1.+2.*abs(q.y))/3.);}`)
const limestone=wgslFn(`fn limestone(p:vec3f,q:vec3f,stone:vec3f,relief:vec3f,light:f32)->vec3f{
  let c=cos(q.z);
  let s=sin(q.z);
  let n=normalize(mat3x3f(vec3f(c,0.,s),vec3f(0.,1.,0.),vec3f(-s,0.,c))*((2.*relief-1.)*vec3f(1.,select(-1.,1.,q.y>=0.),1.)));
  let u=p.xz+p.y*vec2f(.58,.94);
  let moss=reefNoise(u*2.7)+.45*reefNoise(u*23.)+.26*n.y;
  let pigment=stone*stone*mix(vec3f(1.38,1.21,1.24),vec3f(.74,1.21,.48),smoothstep(.71,1.14,moss));
  return pigment*(.23+.95*smoothstep(-.47,.69,q.y))*reefSun(n,light);
}`,[textureNoise])

const porous=wgslFn(`fn coralGarden(p:vec3f,normal:vec3f,c:vec3f,light:f32)->vec3f{
  let n=normalize(normal);
  let u=p.xz+p.y*vec2f(.53,.97);
  let drift=reefNoise(u*3.87);
  let speck=reefNoise((p.xy+.53*p.z)*26.+drift);
  let damage=smoothstep(.73,.84,.69*drift+.31*speck);
  let algae=mix(vec3f(.098,.13,.044),vec3f(.46,.387,.24),smoothstep(.4,.77,speck));
  // Raised, pitted calices. Perturb the smooth normal with the surface
  // gradient of the height field, fading below a two-pixel footprint.
  let q=u*72.+vec2f(.77*speck,drift*4.);
  let cell=fract(q)-.5;
  let r=length(cell);
  let fine=1.-smoothstep(.21,.84,length(fwidth(q)));
  let lip=smoothstep(.04,.24,r)*(1.-smoothstep(.24,.47,r));
  let h=.0021*lip+.006*speck;
  let a=dpdx(p);
  let b=dpdy(p);
  let x=cross(b,n);
  let y=cross(n,a);
  let det=dot(a,x);
  let bump=normalize(max(abs(det),1e-10)*n-sign(det)*(dpdx(h)*x+dpdy(h)*y));
  let tone=mix(c,algae,damage)*(.53+.74*speck+.21*drift+fine*(.29*lip-.12));
  return tone*reefSun(normalize(mix(n,bump,.28+.46*fine)),light);
}`,[textureNoise])

// A neutral texel keeps the first frame independent of the network.
function surfaceMap(url:string,uv:Node<'vec2'>,fallback:number[],tile=false){
  const neutral=new DataTexture(new Uint8Array([...fallback,255]),1,1)
  neutral.needsUpdate=true
  const node=texture(neutral,uv)
  let disposed=false
  if(typeof document!=='undefined')new TextureLoader().load(url,map=>{
    if(disposed){map.dispose();return}
    map.flipY=false
    map.wrapS=RepeatWrapping
    if(tile)map.wrapT=RepeatWrapping
    node.value=map
    neutral.dispose()
  },undefined,()=>{})
  return {rgb:node.rgb,dispose(){disposed=true;node.value.dispose()}}
}

function bottomGeometry(){
  const g=new PlaneGeometry(40,52,128,160).rotateX(-Math.PI/2)
  const a=g.attributes.position
  const widen=(x:number)=>x+Math.sign(x)*.66*max(0,abs(x)-14)**2
  for(let i=0;i<a.count;i++){
    const x=widen(a.getX(i)),z=widen(a.getZ(i))
    a.setXYZ(i,x,bed(x,z),z)
  }
  return g
}

// A fusiform body, forked caudal fin, paired pectorals, separate pupils
// and an iridescent lateral line. Local +X is the swimming direction.
function shoal(){
  const rand=random(97),b=new Batch(360)
  const sections=[
    [-.36,.027,.022],[-.27,.069,.043],[-.13,.124,.069],[.04,.151,.082],
    [.17,.142,.081],[.29,.101,.059],[.36,.054,.034],[.403,.009,.007],
  ]
  const n=12
  const rings=sections.map(([x,h,w])=>Array.from({length:n},(_,i)=>v(x,h*cos(tau*i/n),w*sin(tau*i/n))))
  for(let j=1;j<rings.length;j++)for(let i=0;i<n;i++){
    const k=(i+1)%n,a=rings[j-1],c=rings[j]
    const color=[0x1a6576,0x27889c,0x72ced5,0xa4e0dd,0xe1efe0,0xffffeb][min(i,n-i-1)]
    b.quad(a[i],a[k],c[k],c[i],color)
  }
  for(const s of [-1,1]){
    const p=v(.24,.044,s*.079)
    b.rod(p,offset(p,0,0,.003*s),.032,0xffcb40,.032,9)
    b.rod(offset(p,0,0,.004*s),offset(p,0,0,.006*s),.022,0x061628,.022,9)
    b.tri(v(.18,-.03,.077*s),v(.08,-.021,.084*s),v(-.06,-.081,.183*s),0xf9b119)
    b.quad(v(-.36,.026*s,0),v(-.566,.164*s,0),v(-.456,0,0),v(-.35,-.016*s,0),0xffcb23)
    b.tri(v(-.24,.071*s,0),v(.13,.135*s,0),v(-.14,.203*s,0),s>0?0xe99813:0xdac571)
    for(let j=1;j<5;j++){
      const q=(i:number,o:number)=>v(sections[i][0],o,sections[i][2]*s*1.036)
      b.quad(q(j,0),q(j,.022),q(j+1,.022),q(j+1,0),0xffc920)
    }
  }
  const shape=b.geometry(false)
  const g=new InstancedBufferGeometry()
  g.setAttribute('position',shape.attributes.position)
  g.setAttribute('color',shape.attributes.color)
  g.instanceCount=129
  const seeds=new InstancedBufferAttribute(new Float32Array(4*g.instanceCount),4)
  for(let i=0;i<g.instanceCount;i++)seeds.setXYZW(i,rand(),rand(),rand(),i<78?0:i<116?1:2)
  g.setAttribute('fishSeed',seeds)
  return g
}

const swim=wgslFn(`fn shoalMotion(q:vec3f,seed:vec4f,pose:vec4f,course:vec4f)->vec3f{
  let heading=course.xyz;
  let side=normalize(cross(heading,vec3f(0.,1.,0.)));
  let across=side*cos(course.w)+cross(side,heading)*sin(course.w);
  let up=cross(across,heading);
  let size=select(.193+.12*seed.z,.45+.17*seed.z,seed.w>1.5);
  let flex=pow(.47-q.x,2.)*.15*sin(pose.w+q.x*6.7);
  return pose.xyz+size*(heading*q.x+up*q.y+across*(q.z+flex));
}`)

const scales=wgslFn(`fn reefFish(p:vec3f,eye:vec3f,q:vec3f,tint:vec3f,light:f32,kind:f32)->vec3f{
  let a=cross(dpdx(p),dpdy(p));
  let n=a*inverseSqrt(max(1e-24,dot(a,a)))*sign(dot(a,eye-p));
  let view=normalize(eye-p);
  let sheen=pow(1.-saturate(dot(n,view)),3.);
  let spark=pow(saturate(dot(n,normalize(view+vec3f(-.60,.64,-.48)))),60.);
  let stripe=smoothstep(.46,.88,sin(q.x*39.+q.y*3.));
  let pigment=select(tint,mix(tint,tint*vec3f(.24,.62,1.32),.76),kind>.5);
  let copper=vec3f(1.24,.55,.03)*(1.-.87*stripe);
  let body=select(pigment,copper,kind>1.5&&q.x<.19&&q.x> -.33);
  return body*(reefSun(n,.71*light)+.14)+vec3f(.26,.46,.51)*sheen+spark*.86;
}`,[textureNoise])

export function createDiveReef(scene:Scene,light:(p:Node<'vec3'>)=>Node<'float'>,detail=true,
  bake?:(g:BufferGeometry)=>void) {
  const gardenBed=garden(detail,bake)
  const surface=attribute('surface','vec3')
  const uv=rockUV(surface) as Node<'vec2'>
  const beach=surfaceMap(sandURL,sandUV(positionWorld) as Node<'vec2'>,[128,128,145],true)
  const stone=surfaceMap(stoneURL,uv,[106,93,80])
  const relief=surfaceMap(reliefURL,uv,[128,255,128])
  const args={p:positionWorld,c:attribute('color','vec3'),light:light(positionWorld)}
  const sand=new MeshBasicNodeMaterial({side:DoubleSide})
  sand.colorNode=bottom(positionWorld,args.light,beach.rgb) as Node<'vec3'>
  const coral=new MeshBasicNodeMaterial({side:DoubleSide})
  coral.colorNode=porous({...args,normal:attribute('normal','vec3')}) as Node<'vec3'>
  const rock=new MeshBasicNodeMaterial({side:DoubleSide})
  rock.colorNode=limestone(positionWorld,surface,stone.rgb,relief.rgb,args.light) as Node<'vec3'>
  const silver=new MeshBasicNodeMaterial({side:DoubleSide})
  const seed=attribute('fishSeed','vec4')
  silver.positionNode=swim({q:positionGeometry,seed,
    pose:attribute('fishPose','vec4'),course:attribute('fishHeading','vec4')}) as Node<'vec3'>
  silver.colorNode=scales({p:positionWorld,eye:cameraPosition,q:positionGeometry,
    tint:args.c,light:args.light,kind:seed.w}) as Node<'vec3'>
  const fish=new Mesh(shoal(),silver)
  fish.frustumCulled=false
  const animate=createShoal(fish.geometry,gardenBed.channel)
  const objects=[new Mesh(bottomGeometry(),sand),new Mesh(gardenBed.coral,coral),new Mesh(gardenBed.stone,rock),fish]
  const names=['Rippled sand','Coral shelves','Reef limestone','Yellowtail shoals']
  objects.forEach((mesh,i)=>mesh.name=names[i])
  scene.add(...objects)
  let disposed=false
  return {
    cameraFloor:gardenBed.cameraFloor,
    swim(...args:Parameters<typeof animate>){
      if(disposed)throw new Error('Reef has been disposed')
      animate(...args)
    },
    update(t:number){
      if(disposed)throw new Error('Reef has been disposed')
      if(!Number.isFinite(t))throw new RangeError('Invalid reef time')
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const map of [stone,relief,beach])map.dispose()
      for(const mesh of objects){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
