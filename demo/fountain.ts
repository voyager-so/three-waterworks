import {
  BufferAttribute, BufferGeometry, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshBasicNodeMaterial, PlaneGeometry, Vector3 as V, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraPosition, cameraWorldMatrix, positionGeometry, positionWorld, normalWorld,
  uniform, uv, varying, wgsl, wgslFn,
} from 'three/tsl'
import { Batch, type Tint } from './assets-geometry'

const {sin,cos,PI,sqrt}=Math
const tau=2*PI
const v=(x:number,y:number,z:number)=>new V(x,y,z)
const stations=[-3.3,3.3]
const nozzle={x:-5.53,y:1.39,vx:4.12,vy:.48,radius:.102}
const g=9.81
const flight=(nozzle.vy+sqrt(nozzle.vy**2+2*g*nozzle.y))/g
const hit=nozzle.x+nozzle.vx*flight

// Sculpture coordinates are relative to the mouth, depth towards the pool.
const bronze=0x965930,gilt=0xd99547,verdigris=0x486756,dark=0x341d14,black=0x150f0b
const marble=0xe2caab
function lions(){
  const b=new Batch(85000)
  const smooth:number[]=[]
  for(const z0 of stations){
    const point=(x:number,y:number,z:number)=>v(-5.98+x,nozzle.y+y,z0+z)
    // Revolve or deform a profile using shared rings without radial end caps.
    function rings(m:number,n:number,c:Tint,p:(u:number,a:number)=>V){
      const points=Array.from({length:m+1},(_,j)=>Array.from({length:n},(_,i)=>p(j/m,tau*i/n)))
      const normals=points.map((row,j)=>row.map((_,i)=>{
        const a=points[Math.max(0,j-1)],d=points[Math.min(m,j+1)]
        const across=(r:V[])=>r[(i+1)%n].clone().sub(r[(i+n-1)%n])
        const edge=across(row).multiplyScalar(2).add(across(a)).add(across(d))
        return edge.cross(d[i].clone().sub(a[i])).normalize()
      }))
      function vertex(j:number,i:number){
        b.vertex(points[j][i],c)
        const {x,y,z}=normals[j][i]
        smooth.push(x,y,z)
      }
      for(let j=0;j<m;j++)for(let i=0;i<n;i++){
        const k=(i+1)%n
        vertex(j,i); vertex(j,k); vertex(j+1,k)
        vertex(j+1,k); vertex(j+1,i); vertex(j,i)
      }
    }
    function oval(x:number,y:number,z:number,d:number,h:number,w:number,c:Tint,tilt=0,n=16){
      rings(n/2,n,c,(u,a)=>{
        const s=w*sin(PI*u)*sin(a)
        return point(x+d*sin(PI*u)*cos(a),y+h*cos(PI*u)+tilt*s,z+s)
      })
    }
    function disk(y:number,x:number,r:number,x1:number,r1:number,c:Tint){
      rings(1,56,c,(u,a)=>{
        const k=r+u*(r1-r)
        return point(x+u*(x1-x),y+k*cos(a),k*sin(a))
      })
    }
    function slab(y:number,w:number,h:number,d:number,c:Tint){
      smooth.push(...Array(36*3).fill(0))
      const p=(s:number,k:number,r:number)=>point(-.32+d*s/2,y+h*k/2,w*r/2)
      for(const i of [-1,1]){
        b.quad(p(i,-1,-1),p(i,1,-1),p(i,1,1),p(i,-1,1),c)
        b.quad(p(-1,i,-1),p(1,i,-1),p(1,i,1),p(-1,i,1),c)
        b.quad(p(-1,-1,i),p(1,-1,i),p(1,1,i),p(-1,1,i),c)
      }
    }
    slab(-1.036,1.93,.207,.693,0x524239)
    slab(-.898,1.84,.074,.711,marble)
    slab(-.354,1.62,1.03,.624,0xb69872)
    slab(-.771,1.76,.103,.712,marble)
    slab(-.718,1.72,.036,.672,bronze)
    disk(.166,-.632,0,-.632,.81,marble)
    disk(.166,-.632,.81,-.008,.81,marble)
    disk(.166,-.008,.81,-.008,0,marble)
    disk(.166,-.01,.766,.047,.726,0xd2ac76)
    disk(.166,.047,.726,.059,.712,gilt)
    disk(.166,.059,.712,.039,.65,dark)
    disk(.166,.039,.65,.038,0,verdigris)
    for(let k=0;k<42;k++){
      const a=tau*k/42
      oval(.064,.166+.691*cos(a),.691*sin(a),.016,.021,.021,k%2?bronze:gilt,0,8)
    }
    // A cast mane of fluted locks in two alternating rows.
    for(let j=0;j<2;j++)for(let i=0;i<26;i++){
      const start=tau*(i+j*.5)/26
      const curl=sin(i*4.5+j)
      rings(9,10,(i+j)%4?bronze:verdigris,(u,a)=>{
        const r=.285+.341*u-j*.064+.024*sin(i*9.7)*u
        const taper=.084*(1-.85*u*u)
        const angle=start+.136*sin(4.7*u+.21)*curl+sin(a)*taper/r
        const depth=.093+.063*j+.07*sin(PI*u)-.044*u+taper*cos(a)*(1+.21*cos(4*a))
        return point(depth,.193+r*cos(angle),r*sin(angle))
      })
    }
    oval(.176,.258,0,.195,.34,.342,bronze,0,24)
    oval(.287,-.146,0,.119,.1,.167,bronze)
    oval(.32,.303,0,.096,.19,.101,bronze)
    for(const s of [-1,1]){
      oval(.202,.509,.335*s,.074,.138,.103,bronze,.43*s)
      oval(.241,.519,.348*s,.047,.103,.073,dark,.43*s)
      oval(.243,.212,.225*s,.116,.143,.147,bronze,.55*s)
      oval(.307,.354,.161*s,.073,.078,.113,dark,.32*s)
      oval(.371,.348,.155*s,.036,.039,.067,gilt,.25*s)
      oval(.403,.349,.149*s,.009,.028,.021,black)
      oval(.411,.359,.143*s,.006,.008,.008,marble,0,8)
      oval(.34,.43,.156*s,.077,.055,.159,bronze,.32*s)
      oval(.346,.137,.121*s,.116,.125,.147,bronze,-.29*s)
      for(let i=0;i<7;i++){
        const y=.124+.044*(i%2),z=.107+i*.016
        oval(.458-.0042*i,y,z*s,.007,.009,.009,dark,0,8)
      }
      for(let i=0;i<4;i++){
        rings(6,8,i===0?gilt:bronze,(u,a)=>{
          const r=.033*(1-.86*u)
          return point(.304-u*.129+r*cos(a),.35+.14*i/4-.25*u+.083*sin(PI*u)+r*sin(a),s*(.224+.16*u+.027*i))
        })
      }
    }
    oval(.434,.242,0,.083,.066,.138,dark)
    for(const s of [-1,1])oval(.499,.235,.065*s,.017,.025,.044,black,.21*s)
    disk(0,.284,.15,.408,.137,bronze)
    disk(0,.409,.145,.448,.13,gilt)
    disk(0,.448,.13,.451,.106,bronze)
    disk(0,.451,.106,.431,.001,black)
  }
  const geo=b.geometry()
  // Smooth only within each cast form, retaining crisp plinth corners.
  const normals=geo.getAttribute('normal')
  for(let i=0;i<smooth.length;i+=3){
    if(smooth[i]||smooth[i+1]||smooth[i+2])normals.setXYZ(i/3,smooth[i],smooth[i+1],smooth[i+2])
  }
  return geo
}

const grain=wgsl(`
fn fountHash(p:vec2f)->f32{
  var q=fract(p.xyx*vec3f(.1031,.103,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
fn fountNoise(p:vec2f)->f32{
  let i=floor(p);
  let f=fract(p);
  let u=f*f*(3.-2.*f);
  return mix(mix(fountHash(i),fountHash(i+vec2f(1.,0.)),u.x),
    mix(fountHash(i+vec2f(0.,1.)),fountHash(i+1.),u.x),u.y);
}
fn fountNormal(p:vec3f,eye:vec3f)->vec3f{
  let a=cross(dpdx(p),dpdy(p));
  return a*inverseSqrt(max(1e-23,dot(a,a)))*sign(dot(eye-p,a));
}
`)

const cast=wgslFn(`fn fountCast(p:vec3f,eye:vec3f,c:vec3f,t:f32,s:vec3f)->vec3f{
  let n=normalize(mix(s,fountNormal(p,eye),.081));
  let view=normalize(eye-p);
  let q=p.yz+p.x*vec2f(.48,.76);
  let coarse=fountNoise(q*6.);
  let wear=fountNoise(q*29.+coarse*.69);
  let fine=fountNoise(q*93.+wear);
  let streak=fountNoise(q*vec2f(1.4,46.)+coarse);
  let occlusion=saturate(.46+.36*coarse+.18*wear+.23*n.y);
  let stone=c.b>.22;
  let rust=smoothstep(.44,.76,.45*coarse+.36*wear+.23*fine+.12*streak-.13*n.y);
  let tint=mix(c,vec3f(.028,.175,.134),select(.62,.09,stone)*rust);
  let front=saturate(dot(n,normalize(vec3f(.6,.91,-.33))));
  let light=vec3f(.083,.12,.14)+vec3f(1.45,1.13,.82)*front;
  let ray=reflect(-view,n);
  let rim=pow(1.-saturate(dot(n,view)),3.);
  let sky=smoothstep(.85,.98,dot(ray,normalize(vec3f(.38,.86,-.27))));
  let pool=smoothstep(-.1,.31,-ray.y)*.27;
  let shine=pow(saturate(dot(ray,normalize(vec3f(.64,.51,.19)))),54.);
  let env=sky*vec3f(1.34,.92,.63)+pool*vec3f(.13,.58,.54)+vec3f(1.55,1.23,.83)*shine;
  let patina=(.61+.26*wear+.29*fine)*occlusion;
  let gloss=select((.43+rim*.57)*(1.-.81*rust),.041,stone);
  let wet=1.-smoothstep(.33,.85,p.y+.1*streak);
  let dance=sin(6.*t+7.*p.z+2.*wear);
  return tint*light*patina+env*(gloss+wet*.21)+vec3f(.022,.073,.061)*wet*(1.+dance);
}`,[grain])


// Parametric quads for both emitters in one draw. The station is constant
// over each connected component, so varying phases never cross a triangle.
function sheets(nx:number,ny:number){
  const mesh=new BufferGeometry(),p:number[]=[],index:number[]=[]
  for(const z of stations){
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
      const k=p.length/3
      p.push(i/nx,j/ny,z)
      if(i<nx&&j<ny)index.push(k,k+1,k+nx+1,k+1,k+nx+2,k+nx+1)
    }
  }
  mesh.setIndex(index)
  mesh.setAttribute('position',new BufferAttribute(new Float32Array(p),3))
  return mesh
}

// Constant head. Flow changes the aperture area, not the ballistic reach.
// The radius contracts with 1/sqrt(speed) to preserve volumetric flow.
const arc=wgslFn(`fn fountTrajectory(q:vec3f,t:f32,flow:f32)->vec3f{
  let age=q.x*${flight+.048};
  let angle=q.y*6.2831853;
  let vy=${nozzle.vy}-${g}*age;
  let v=vec2f(${nozzle.vx},vy);
  let tangent=normalize(v);
  let pos=vec3f(${nozzle.x}+${nozzle.vx}*age,${nozzle.y}+(${nozzle.vy}-4.905*age)*age,q.z);
  let radial=vec3f(-tangent.y*cos(angle),tangent.x*cos(angle),sin(angle));
  let pulse=t-age+q.z;
  let corrugation=sin(3.*angle+39.*pulse+age*6.)+.66*sin(7.*angle-62.*pulse);
  let wear=fountNoise(vec2f(26.*pulse,4.*sin(angle)+2.*cos(angle)+pulse));
  let swell=1.+(.006+.055*q.x)*corrugation+q.x*(.34*(wear-.5)+.058*sin(15.*pulse));
  let radius=${nozzle.radius}*sqrt(flow*${nozzle.vx}/length(v))*swell;
  return pos+radial*radius+vec3f(0.,.011*sin(42.*pulse),.024*sin(23.*pulse))*q.x*q.x;
}`,[grain])

const glass=wgslFn(`fn fountGlass(p:vec3f,q:vec3f,eye:vec3f,t:f32)->vec4f{
  let age=q.x*${flight+.048};
  let theta=q.y*6.2831853;
  let k=normalize(vec2f(${nozzle.vx},${nozzle.vy}-9.81*age));
  let base=vec3f(-k.y*cos(theta),k.x*cos(theta),sin(theta));
  let uv=vec2f(15.*(t-age+q.z),3.4*sin(theta)+1.8*cos(theta));
  let wave=fountNoise(uv);
  let detail=fountNoise(uv*vec2f(2.31,2.47)+wave);
  let glare=fountNoise(uv*vec2f(7.4,6.1)+detail);
  let air=smoothstep(.625,.86,.41*wave+.34*detail+.25*glare+.15*q.x);
  let eyeRay=normalize(eye-p);
  let face=fountNormal(p,eye);
  let side=select(-1.,1.,dot(eyeRay,base)>0.);
  let curve=base*side;
  let n=normalize(mix(curve,face,.29)+vec3f(detail-.5,wave-.5,glare-.5)*(.194+.27*q.x));
  let reflected=reflect(-eyeRay,n);
  let sun=normalize(vec3f(-.42,.86,-.29));
  let key=saturate(dot(sun,reflected));
  let glass=pow(1.-saturate(dot(n,eyeRay)),3.);
  let fresnel=.081+.88*glass;
  let pool=vec3f(.012,.226,.225);
  let roof=vec3f(.56,.35,.168);
  let wall=mix(vec3f(.074,.048,.023),roof,smoothstep(.24,.86,sin(reflected.z*18.+12.*reflected.x)));
  let sky=smoothstep(.68,.91,dot(reflected,normalize(vec3f(.15,.93,-.42))));
  let env=mix(pool,wall,smoothstep(-.18,.23,reflected.y))+sky*vec3f(3.,3.3,3.1);
  let folds=pow(saturate(1.-abs(.52-wave)*7.),2.);
  let through=mix(vec3f(.006,.052,.07),vec3f(.43,.86,.72),smoothstep(.27,.81,wave*.57+.43*detail));
  let sparkle=pow(saturate((glare-.56)*3.4),3.)*folds;
  let spec=pow(key,94.)*15.+pow(key,19.)*.62+sparkle*2.7;
  let aeration=air*(.1+.91*q.x);
  let c=mix(through,env,fresnel)*(.59+.57*glare)+vec3f(1.,.86,.54)*spec+vec3f(.99,1.28,1.34)*aeration;
  return vec4f(c,saturate(.262+.48*glass+spec+.45*sky+.27*detail+aeration));
}`,[grain])

const ringPosition=wgslFn(`fn fountRing(p:vec3f,t:f32,flow:f32)->vec3f{
  let q=(p.xy-.5)*vec2f(2.62,2.18);
  let r=length(q);
  let t0=t+p.z;
  let surge=.11*exp(-r*r*18.)*(.87+.27*sin(6.1*t0+q.x*11.)+.21*sin(49.*r-13.*t0));
  let level=.012+surge*sqrt(flow)+.009*cos(32.*r-9.*t0)*exp(-3.*r);
  return vec3f(q.x+${hit},level,q.y+p.z);
}`)
const ringColor=wgslFn(`fn fountRingColor(q:vec3f,t:f32,flow:f32,foam:f32)->vec4f{
  let p=(q.xy-.5)*vec2f(2.62,2.18);
  let r=length(p);
  let outward=p/max(r,.031);
  let drift=p-vec2f(t*.47,t*.021)+q.z;
  let boil=fountNoise(6.*drift);
  let foamlet=fountNoise(17.*drift+.93*boil);
  let fine=fountNoise(63.*drift+foamlet);
  let phase=fract(2.14*length(p-vec2f(.081,0.))-1.04*(t+q.z)+.39*boil);
  let filaments=pow(saturate(1.-abs(phase-.45)*4.9),2.);
  let depth=length(vec2f(p.x*.83,p.y))-.12*outward.x;
  let density=exp(-max(0.,depth)*2.93/sqrt(max(.04,flow)));
  let texture=.47*boil+.31*foamlet+.22*fine;
  let mask=smoothstep(.81,1.16,1.28*density+texture+filaments*.26);
  let edge=1.-smoothstep(.62,1.,r);
  let opacity=saturate(edge*foam*sqrt(flow)*(.97*mask+.29*density));
  let shade=.47+.61*foamlet+.22*boil;
  let dye=mix(vec3f(.062,.38,.36),vec3f(.82,1.09,1.17)*shade,mask);
  return vec4f(dye*(.61+.69*fine),opacity);
}`,[grain])


const throwDrops=wgslFn(`fn fountThrow(
  q:vec3f,s:vec4f,z:f32,cam:mat4x4f,t:f32,flow:f32
)->vec4f{
  let gain=sqrt(flow);
  let keep=smoothstep(s.w-.09,s.w+.09,flow);
  let a=6.283185*s.x;
  let side=vec2f(cos(a),sin(a));
  let power=gain*(.23+2.53*s.y*s.y*s.y);
  let life=.088+.184*power;
  let f=fract(s.z+t/life);
  let age=f*life;
  let drift=vec3f(.36+.72*power*side.x,.5*life*9.81,.64*power*side.y);
  var center=vec3f(${hit}+.14*side.x,.062,z+.109*side.y);
  center+=age*(drift-vec3f(0.,4.905*age,0.));
  var v=drift-vec3f(0.,9.81*age,0.);
  var fade=smoothstep(.0,.18,f)*(1.-smoothstep(.59,1.,f));
  // Slender beads detach from the narrowing stream before impact.
  if(s.z<.32){
    let phase=fract(s.w+t/${flight});
    let u=phase*${flight};
    let r=.083*gain+.082*u*s.y;
    center=vec3f(${nozzle.x}+${nozzle.vx}*u,${nozzle.y}+u*(.48-4.905*u)+r*side.x,z+r*side.y);
    v=vec3f(${nozzle.vx},.48-9.81*u,0.);
    fade=smoothstep(.17,.7,phase)*(1.-smoothstep(.95,1.,phase));
  }
  let r=(.003+.014*s.x*s.y)*gain;
  let pos=center+r*(q.x*cam[0].xyz+q.y*cam[1].xyz)+v*q.y*.003;
  return vec4f(pos,saturate(fade*(.53+.51*s.w)*keep));
}`)

// Resolve a bright upper glint and a transmitted pool-coloured core.
// Keep only the glint on drops too small to resolve both sides.
const bead=wgslFn(`fn jetBead(uv:vec2f,cam:mat4x4f)->vec4f{
  let q=2.*uv-1.;
  let r2=dot(q,q);
  let n=cam[0].xyz*q.x+cam[1].xyz*q.y+cam[2].xyz*sqrt(max(0.,1.-r2));
  let ray=reflect(-cam[2].xyz,n);
  let glint=pow(saturate(dot(ray,normalize(vec3f(-.42,.86,-.29)))),8.);
  let rim=smoothstep(.34,.86,r2);
  let sky=smoothstep(.07,.89,ray.y);
  let light=mix(vec3f(.066,.29,.26),vec3f(1.,1.2,1.22),sky)+rim*.53;
  let alpha=(.28+.49*rim+.38*sky+glint)*(1.-smoothstep(.63,1.,r2));
  return vec4f(light+vec3f(3.6,3.2,2.4)*glint,saturate(alpha));
}`)

function droplets(){
  const count=stations.length*672
  const geometry=new InstancedBufferGeometry()
  const quad=new PlaneGeometry()
  geometry.setIndex(quad.index)
  for(const [name,a] of Object.entries(quad.attributes))geometry.setAttribute(name,a)
  const seed=new InstancedBufferAttribute(new Float32Array(count*4),4)
  const z=new InstancedBufferAttribute(new Float32Array(count),1)
  let state=12853
  const random=()=> (state=Math.imul(state,1664525)+1013904223>>>0)/4294967296
  for(let i=0;i<count;i++){
    seed.setXYZW(i,random(),random(),random(),random())
    z.setX(i,stations[i%stations.length])
  }
  geometry.setAttribute('dropSeed',seed)
  geometry.setAttribute('station',z)
  geometry.instanceCount=count
  return geometry
}

// Keep the clearance ramp active even when flow is off: toggling the
// fountain should not fling an orbit camera upward. Include both the jet
// and the upper part of the casting protruding over the coping.
function cameraFloor(x:number,z:number){
  const age=Math.min(flight,Math.max(0,(x-nozzle.x)/nozzle.vx))
  const y=nozzle.y+age*(nozzle.vy-.5*g*age)
  let level=0
  for(const z0 of stations){
    const dz=Math.abs(z-z0)
    const dx=Math.max(0,nozzle.x-x,x-hit)
    const head=2.62-1.6*Math.max(0,x+5.8,dz-.82)
    level=Math.max(level,head,y+.52-1.5*Math.hypot(dx,dz))
  }
  return level
}

export function createFountain(scene:Scene){
  const time=uniform(0)
  const bronzeMaterial=new MeshBasicNodeMaterial({side:DoubleSide})
  bronzeMaterial.colorNode=cast({p:positionWorld,eye:cameraPosition,c:attribute('color','vec3'),s:normalWorld,t:time}) as Node<'vec3'>
  const heads=new Mesh(lions(),bronzeMaterial)
  const gain=uniform(1),froth=uniform(1)
  function layer(geometry:BufferGeometry,offset:Node<'vec3'>,paint:Node<'vec4'>,order:number){
    const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide})
    material.forceSinglePass=true
    material.positionNode=offset
    material.colorNode=paint.rgb
    material.opacityNode=paint.a
    const mesh=new Mesh(geometry,material)
    mesh.frustumCulled=false
    mesh.renderOrder=order
    return mesh
  }
  const q=varying(positionGeometry)
  const jets=layer(sheets(136,32),arc({q:positionGeometry,t:time,flow:gain}) as Node<'vec3'>,
    glass({p:positionWorld,q,eye:cameraPosition,t:time}) as Node<'vec4'>,2)
  const rings=layer(sheets(56,46),ringPosition({p:positionGeometry,t:time,flow:gain}) as Node<'vec3'>,
    ringColor({q,t:time,flow:gain,foam:froth}) as Node<'vec4'>,3)
  const particle=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const motion=throwDrops({q:positionGeometry,s:attribute('dropSeed','vec4'),z:attribute('station','float'),
    cam:cameraWorldMatrix,t:time,flow:gain}) as Node<'vec4'>
  particle.positionNode=motion.xyz
  const drop=bead({uv:uv(),cam:cameraWorldMatrix}) as Node<'vec4'>
  particle.opacityNode=drop.a.mul(varying(motion.w))
  particle.colorNode=drop.rgb
  const drops=new Mesh(droplets(),particle)
  drops.renderOrder=4
  drops.frustumCulled=false
  const parts=[heads,jets,rings,drops]
  parts.forEach((m,i)=>m.name=['Bronze lions','Fountain jets','Fountain foam','Fountain spray'][i])
  let disposed=false
  scene.add(...parts)
  return {
    cameraFloor,
    impacts:stations.map(z=>({x:hit,z,vx:nozzle.vx,vy:nozzle.vy-g*flight,radius:nozzle.radius})),
    update(t:number,spray:boolean,foam:number,flow:number){
      if(disposed)throw new Error('Fountain disposed')
      if(![t,foam,flow].every(Number.isFinite))throw new RangeError('Invalid fountain controls')
      time.value=t
      gain.value=Math.max(0,Math.min(1.5,flow))
      froth.value=foam
      jets.visible=gain.value>0
      rings.visible=jets.visible&&foam>0
      drops.visible=jets.visible&&spray
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const m of parts){
        m.removeFromParent()
        m.geometry.dispose()
        m.material.dispose()
      }
    },
  }
}
