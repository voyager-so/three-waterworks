import {thumbnail,imageAsset} from './first-assets'
import {opening,detail as loadDetail} from './preload'
import {
  DataTexture, DoubleSide, RepeatWrapping, Texture, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3 as V, type BufferGeometry, type Node, type Scene,
} from 'three/webgpu'
import { attribute, cameraPosition, positionGeometry, positionWorld, texture, uniform, wgsl, wgslFn } from 'three/tsl'
import { createShoal } from './shoal'
import { bed, garden } from './dive-garden'
import { Batch } from './assets-geometry'

const stoneURL=new URL('./assets/dive-stone.webp',import.meta.url).href
const reliefURL=new URL('./assets/dive-relief.webp',import.meta.url).href
const sandURL=new URL('./assets/dive-sand.webp',import.meta.url).href

const {sin,cos,abs,max}=Math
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

// The undeformed coordinates stay attached to the soft tissue during surge.
const sway=wgslFn(`fn surge(q:vec3f,w:f32,t:f32)->vec3f{
  let u=sin(t*1.21+.54*q.x+.89*q.z)+.43*sin(t*1.77+.75*q.z);
  let v=cos(.83*t-.44*q.x+q.z)+.23*sin(2.74*t+q.y*4.);
  return q+w*vec3f(.14*u,-.009*(u*u+v*v),.105*v);
}`)

const porous=wgslFn(`fn coralGarden(p:vec3f,normal:vec3f,c:vec3f,light:f32)->vec3f{
  let n=normalize(normal);
  let u=p.xz+p.y*vec2f(.53,.97);
  let drift=reefNoise(u*3.87);
  let speck=reefNoise((p.xy+.53*p.z)*26.+drift);
  let damage=smoothstep(.73,.84,.69*drift+.31*speck);
  let algae=mix(vec3f(.098,.13,.044),vec3f(.46,.387,.24),smoothstep(.4,.77,speck));
  // Raised, pitted calices. Perturb the smooth normal with the surface
  // gradient of the height field, fading below a two-pixel footprint.
  let q=u*72.+vec2f(2.97*speck,drift*8.+2.33*speck);
  let cell=fract(q)-.5;
  let r=length(cell);
  let fine=1.-smoothstep(.21,.84,length(fwidth(q)));
  let lip=smoothstep(.04,.24,r)*(1.-smoothstep(.24,.47,r));
  let h=.0011*lip*fine+.011*speck;
  let a=dpdx(p);
  let b=dpdy(p);
  let x=cross(b,n);
  let y=cross(n,a);
  let det=dot(a,x);
  let bump=normalize(max(abs(det),1e-10)*n-sign(det)*(dpdx(h)*x+dpdy(h)*y));
  let tone=mix(c,algae,damage)*(.53+.74*speck+.21*drift+fine*(.29*lip-.12));
  let face=normalize(mix(n,bump,.45+.39*fine));
  let wax=smoothstep(.32,.8,c.r-c.b)*(.44+.66*speck);
  let back=vec3f(.92,.039,.012)*wax*(.54+.29*light);
  return tone*reefSun(face,light)*vec3f(1.82,.86,.76)+back;
}`,[textureNoise])

// A neutral texel keeps the first frame independent of the network.
function surfaceMap(url:string,uv:Node<'vec2'>,fallback:number[],tile=false){
  const neutral=new DataTexture(new Uint8Array([...fallback,255]),1,1)
  neutral.needsUpdate=true
  const node=texture(neutral,uv)
  let disposed=false
  function apply(image:HTMLImageElement){
    if(disposed)return
    const map=new Texture(image)
    map.needsUpdate=true
    map.flipY=false
    map.wrapS=RepeatWrapping
    if(tile)map.wrapT=RepeatWrapping
    node.value.dispose()
    node.value=map
  }
  if(typeof document!=='undefined'){
    const source=new URL(url)
    const small=thumbnail(source)
    if(small)opening(imageAsset(source,small).then(apply,()=>{}))
    loadDetail(()=>imageAsset(source)).then(apply,()=>{})
  }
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
// and a raised gill cover. Local +X is the swimming direction.
function shoal(detail:boolean){
  const rand=random(97),b=new Batch(360)
  const sections=[
    [-.36,.027,.022],[-.27,.069,.043],[-.13,.124,.069],[.04,.151,.082],
    [.17,.142,.081],[.29,.101,.059],[.36,.054,.034],[.403,.009,.007],
  ]
  const n=detail?18:12,iris=detail?12:9,fins=detail?6:1
  const rings=sections.map(([x,h,w])=>Array.from({length:n},(_,i)=>v(x,h*cos(tau*i/n),w*sin(tau*i/n))))
  for(let j=1;j<rings.length;j++)for(let i=0;i<n;i++){
    const k=(i+1)%n,a=rings[j-1],c=rings[j]
    b.quad(a[i],a[k],c[k],c[i],0xb5d7d8)
  }
  for(const s of [-1,1]){
    const p=v(.24,.044,s*.075)
    b.rod(p,offset(p,0,0,.004*s),.034,0xf9c343,.034,iris)
    b.rod(offset(p,0,0,.005*s),offset(p,0,0,.007*s),.024,0x061628,.024,iris)
    b.tri(v(.179,-.023,.077*s),v(.09,-.011,.09*s),v(-.047,-.086,.16*s),0xb77923)
    // Fin rays fan out around the narrow peduncle.
    const lobe=(t:number)=>v(-.438-.109*t,.139*s*t,0)
    for(let i=0;i<fins;i++){
      const t=i/fins
      b.quad(v(-.35,.027*s*t,0),v(-.35,.027*s*(t+1/fins),0),
        lobe(t+1/fins),lobe(t),0xc68d36)
    }
    b.quad(v(-.251,.072*s,0),v(.131,.122*s,0),v(.038,.196*s,0),v(-.166,.147*s,0),
      s>0?0x845021:0xaa661c)
    if(!detail)continue
    const lip=(t:number)=>v(.155-.044*sin(t),.105*cos(t),s*(.057+.029*sin(t)))
    for(let j=0;j<7;j++){
      const f=lip(j*Math.PI/7),g=lip((j+1)*Math.PI/7)
      b.quad(f,g,offset(g,.011,0,0),offset(f,.011,0,0),0x4c351e)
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
  let size=select(.193+.12*seed.z,.36+.17*seed.z,seed.w>1.5);
  let height=select(.94,1.28+.29*seed.y,seed.w>1.5);
  let flex=pow(.47-q.x,2.)*.15*sin(pose.w+q.x*6.7);
  return pose.xyz+size*(heading*q.x+up*(height*q.y)+across*(q.z+flex));
}`)

const scales=wgslFn(`fn reefFish(p:vec3f,eye:vec3f,q:vec3f,tint:vec3f,light:f32,kind:f32,course:vec4f)->vec3f{
  let a=cross(dpdx(p),dpdy(p));
  let face=a*inverseSqrt(max(1e-24,dot(a,a)))*sign(dot(a,eye-p));
  let view=normalize(eye-p);
  let heading=course.xyz;
  let side=normalize(cross(heading,vec3f(0.,1.,0.)));
  let across=side*cos(course.w)+cross(side,heading)*sin(course.w);
  let up=cross(across,heading);
  // The scale highlights follow the smooth flank and reach the silver
  // belly as the school banks. Keep the eyes and fins separate.
  let body=tint.b>.4;
  let flank=normalize((q.x-.033)*heading+.34*up+7.2*q.y*up+22.*q.z*across);
  let n=normalize(mix(face,flank,select(0.,.71,body)));
  let phase=dot(n,normalize(view+vec3f(-.45,.82,-.36)));
  let gleam=pow(saturate(phase),52.);
  let rim=pow(1.-saturate(dot(n,view)),3.);
  let pearl=reefNoise(q.xy*89.+vec2f(0.,q.z*14.));
  let dorsal=smoothstep(-.117,.149,q.y);
  let silver=mix(vec3f(.86,.88,.78),vec3f(.014,.074,.096),dorsal);
  let bar=q.x*39.+q.y*3.+3.4*q.y*q.y+.57*pearl;
  let bars=smoothstep(.22,.88,sin(bar))*(.49+.51*smoothstep(-.14,.027,q.y));
  let ochre=mix(vec3f(1.04,.386,.036),vec3f(.039,.027,.024),bars);
  let pearlWhite=mix(vec3f(.69,.71,.63),ochre,smoothstep(-.143,-.047,q.y));
  let amber=mix(pearlWhite,vec3f(.37,.29,.178),smoothstep(.19,.33,q.x))*(1.-.68*dorsal);
  let pigment=select(tint,select(silver,amber,kind>1.5),body)*(.81+.36*pearl);
  let flash=vec3f(.61,.92,1.)*(gleam*(.62+2.9*light)+.19*rim);
  let pupil=tint.b<.039&&tint.g<.02;
  let glint=1.-smoothstep(.003,.011,length(q.xy-vec2f(.247,.053)));
  let flankLight=.72+.28*saturate(1.-abs(q.y)*8.);
  let colour=pigment*flankLight*(reefSun(n,.63*light)+.073)+flash*select(.14,1.,body);
  return select(colour,vec3f(.001,.003,.006)+1.4*glint,pupil);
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
  const time=uniform(0),surge=attribute('surge','float')
  if(detail)coral.positionNode=sway(positionGeometry,surge,time) as Node<'vec3'>
  coral.colorNode=porous({...args,p:positionGeometry,normal:attribute('normal','vec3')}) as Node<'vec3'>
  const rock=new MeshBasicNodeMaterial({side:DoubleSide})
  rock.colorNode=limestone(positionWorld,surface,stone.rgb,relief.rgb,args.light) as Node<'vec3'>
  const silver=new MeshBasicNodeMaterial({side:DoubleSide})
  const seed=attribute('fishSeed','vec4')
  silver.positionNode=swim({q:positionGeometry,seed,
    pose:attribute('fishPose','vec4'),course:attribute('fishHeading','vec4')}) as Node<'vec3'>
  silver.colorNode=scales({p:positionWorld,eye:cameraPosition,q:positionGeometry,
    tint:args.c,light:args.light,kind:seed.w,course:attribute('fishHeading','vec4')}) as Node<'vec3'>
  const fish=new Mesh(shoal(detail),silver)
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
      time.value=t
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
