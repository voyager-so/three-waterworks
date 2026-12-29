import {Float32BufferAttribute,DoubleSide,MeshBasicNodeMaterial,Vector3 as V,type BufferGeometry,type Node} from 'three/webgpu'
import {attribute,cameraPosition,positionWorld,wgsl,wgslFn} from 'three/tsl'

const sun=new V(-.69,.27,-.66).normalize()
const saturate=(x:number)=>Math.max(0,Math.min(1,x))
const smooth=(x:number)=>saturate(x)**2*(3-2*saturate(x))

// The sun does not move in this study. Bin projected triangles into a small
// temporary CPU depth atlas, then bake the direct light into the vertex color.
// This includes shadows across ravines and fins, with no runtime shadow pass.
export function bakeAlpenglow(rock:BufferGeometry,ice:BufferGeometry){
  const n=1024
  const depth=new Float32Array(n*n).fill(-1e4)
  const right=new V(0,1,0).cross(sun).normalize(),up=sun.clone().cross(right)
  const world=new V()
  const normal=new V()
  const project=(p:V)=>p.set(n*.5+right.dot(p)*2,n*.43+up.dot(p)*4,sun.dot(p))
  const a=new V(),b=new V(),c=new V()
  for(const geometry of [rock,ice]){
    const points=geometry.attributes.position
    for(let i=0;i<points.count;i+=3){
      project(a.fromBufferAttribute(points,i))
      project(b.fromBufferAttribute(points,i+1))
      project(c.fromBufferAttribute(points,i+2))
      const left=Math.max(0,Math.ceil(Math.min(a.x,b.x,c.x)))
      const right=Math.min(n-1,Math.max(a.x,b.x,c.x))
      const bottom=Math.max(0,Math.ceil(Math.min(a.y,b.y,c.y)))
      const top=Math.min(n-1,Math.max(a.y,b.y,c.y))
      b.sub(a);c.sub(a)
      const det=b.x*c.y-c.x*b.y
      if(Math.abs(det)<1e-6)continue
      for(let y=bottom;y<=top;y++)for(let x=left;x<=right;x++){
        const u=((x-a.x)*c.y-(y-a.y)*c.x)/det
        const v=(b.x*(y-a.y)-b.y*(x-a.x))/det
        if(u>=0&&v>=0&&u+v<=1){
          const j=y*n+x
          depth[j]=Math.max(depth[j],a.z+u*b.z+v*c.z)
        }
      }
    }
  }
  function visibility(p:V){
    const {x,y,z}=project(p)
    if(x<1||x>n-2||y<1||y>n-2)return 1
    const i=Math.floor(y)*n+Math.floor(x)
    const u=x%1,v=y%1
    const a=smooth((z-depth[i]+2.1)*.68),b=smooth((z-depth[i+1]+2.1)*.68)
    const c=smooth((z-depth[i+n]+2.1)*.68),d=smooth((z-depth[i+n+1]+2.1)*.68)
    return (1-v)*(a*(1-u)+b*u)+v*(c*(1-u)+d*u)
  }

  const cover=glacierHorizon(ice)
  for(const geometry of [rock,ice]){
    const {position:p,color}=geometry.attributes
    const glacial=geometry===ice
    const slope=new Float32Array(p.count*3)
    // Group coincident vertices for light interpolation while retaining a
    // fraction of each facet's exposure at sharp ridges.
    const adjacent=new Map<number,V>(),faces=new Float32Array(p.count)
    const key=(i:number)=>(Math.round(p.getX(i)*64)*65536+Math.round(p.getZ(i)*64))*65536+Math.round(p.getY(i)*64)
    for(let i=0;i<p.count;i+=3){
      a.fromBufferAttribute(p,i)
      b.fromBufferAttribute(p,i+1)
      c.fromBufferAttribute(p,i+2)
      normal.copy(b).sub(a).cross(c.sub(a)).normalize()
      if(!glacial&&normal.y<0)normal.negate()
      normal.toArray(faces,i)
      for(let k=i;k<i+3;k++){
        const id=key(k)
        let n=adjacent.get(id)
        if(!n){n=new V();adjacent.set(id,n)}
        n.add(normal)
      }
    }
    for(const n of adjacent.values())n.normalize()
    for(let k=0;k<p.count;k++){
      world.fromBufferAttribute(p,k)
      const y=world.y
      const albedo=color.array[3*k]
      normal.copy(adjacent.get(key(k))!).lerp(a.fromArray(faces,k-k%3),glacial?.49:.32).normalize()
      const open=glacial?cover(world):1
      const facing=Math.max(0,sun.dot(normal))
      const sky=saturate(.52+.43*normal.y+.12*normal.x)
      const lit=facing>0?visibility(world)*facing:0
      const snow=saturate(albedo+.51*normal.y)
      slope[k*3]=glacial?open:snow
      slope[k*3+1]=lit
      slope[k*3+2]=sky
      if(glacial){
        const rim=smooth((albedo-.61)*2.94)*smooth((normal.y+.15)*1.26)
        const blue=(.27+.7*albedo)*(.36+.72*sky)*(.56+.44*smooth(y*.59))
        const thin=smooth((albedo-.46)*1.72)*smooth((y-1.8)*.155)
        const white=thin*(.22+.58*sky)+rim*.46
        const scatter=lit*(.94+.46*albedo)
        const edgeLight=smooth((y-3)*.119)*smooth((-normal.x-.04)*1.8)
        const occlusion=.15+.85*open*open
        color.setXYZ(k,(blue*.019+scatter*(.68+.88*rim)+white*.64+edgeLight*.58)*occlusion,
          (blue*.37+scatter*(.82+.29*rim)+white*.86+edgeLight*.34)*(.28+.72*open),
          (blue*.69+scatter*.76+white*.97+edgeLight*.15)*(.31+.69*open))
      }else{
        const mass=smooth((snow-.57)*3.85),fill=.31+.69*sky
        color.setXYZ(k,(.021+.218*mass)*fill+lit*(.32+2.25*mass),
          (.034+.344*mass)*fill+lit*(.187+1.47*mass),
          (.067+.541*mass)*fill+lit*(.13+.87*mass))
      }
    }
    geometry.setAttribute('relief',new Float32BufferAttribute(slope,3))
  }
}

// Estimate the sky aperture inside each crevasse using the maximum
// elevation along eight short sightlines. No per-frame AO texture.
function glacierHorizon(g:BufferGeometry){
  const p=g.attributes.position,n=192,grid=new Float32Array(n*n)
  const cell=(x:number,z:number)=>Math.round(x*1.42+49)+n*Math.round(z*1.42+177)
  for(let i=0;i<p.count;i++){
    const j=cell(p.getX(i),p.getZ(i))
    grid[j]=Math.max(grid[j],p.getY(i))
  }
  const offsets=[1,n,n+1,n-1,-1,-n,-n-1,1-n]
  return (p:V)=>{
    const j=cell(p.x,p.z)
    let shade=0
    for(const d of offsets){
      const h=Math.max((grid[j+d]-p.y-.26)*.89,(grid[j+2*d]-p.y-.5)*.58,(grid[j+4*d]-p.y-.7)*.33)
      shade+=saturate(h)
    }
    return 1-shade/8
  }
}

const details=wgsl(`
fn alpineHash(uv:vec2f)->f32{
  var q=fract(uv.xyx*vec3f(.1079,.1031,.1397));
  q+=dot(q,q.yzx+31.23);
  return fract((q.x+q.y)*q.z);
}
fn alpineGrain(uv:vec2f)->f32{
  let i=floor(uv);
  let t=fract(uv);
  let w=t*t*(3.-2.*t);
  return mix(mix(alpineHash(i),alpineHash(i+vec2f(1.,0.)),w.x),
    mix(alpineHash(i+vec2f(0.,1.)),alpineHash(i+1.),w.x),w.y)-.5;
}
fn arcticAir(p:vec3f,eye:vec3f,c:vec3f)->vec3f{
  let look=p-eye;
  let d=length(look);
  let haze=1.-exp(-max(0.,d-39.)*(.00117+.00143*exp(-.061*max(0.,p.y))));
  let mu=saturate(dot(normalize(look),normalize(vec3f(-.69,.27,-.66))));
  let peach=pow(mu,19.);
  let mist=mix(vec3f(.33,.51,.76),vec3f(.93,.61,.41),.8*peach);
  return mix(c,mist,haze)+vec3f(.21,.092,.048)*pow(mu,110.);
}`)

const granite=wgslFn(`fn fjordCliffs(p:vec3f,eye:vec3f,c:vec3f,relief:vec3f)->vec3f{
  let pixel=length(fwidth(p));
  let q=vec2f(p.x+.85*p.z,p.y);
  let fault=alpineGrain(vec2f(.061*q.x-.017*p.y,p.y*.147+.043*p.z));
  let dip=p.y+.26*q.x-.14*p.z+3.3*fault;
  let sill=alpineGrain(vec2f(.31*q.x,.82*dip));
  let joints=alpineGrain(vec2f(.7*p.x-.49*p.z+.13*p.y,.16*p.y)+.54*sill);
  let chips=alpineGrain(q*vec2f(2.71,4.1)+.6*joints)*(1.-smoothstep(.09,.44,pixel));
  let bedding=vec2f(.34*q.x,2.13*dip)+.51*joints+.72*sill;
  let ledge=alpineGrain(bedding)*(1.-smoothstep(.13,.88,pixel));
  let fissure=1.-smoothstep(.009,.062+.06*pixel,abs(joints+.33*chips));
  let rock=vec3f(.033,.042,.062)*(.46+.66*relief.z)+vec3f(.51,.296,.139)*relief.y;
  let light=vec3f(.269,.421,.67)*(.52+.56*relief.z)+relief.y*vec3f(2.45,1.7,.97);
  // Snow clings to ledges and gullies, but steep bands remain exposed
  // far above the valley's snow line. Darken wet talus at the water.
  let threshold=relief.x+.38*fault+.52*sill+.46*joints+.43*chips+.29*ledge;
  let snow=smoothstep(.52,.84,threshold)*smoothstep(.19,2.92,p.y+1.2*sill);
  let wet=smoothstep(.08,1.16,p.y+.46*joints);
  let grit=clamp(.96+.47*sill+.24*chips+.77*ledge-.41*fissure,.19,1.36);
  let cliff=mix(rock*grit*mix(.32,1.,wet),light*(.97+.17*chips+.21*sill),snow);
  return arcticAir(p,eye,mix(cliff,c,.115));
}`,[details])

const ice=wgslFn(`fn fjordIce(p:vec3f,eye:vec3f,c:vec3f,relief:vec3f,rest:vec3f)->vec3f{
  let scale=length(fwidth(p));
  let q=vec2f(rest.x+rest.z*.67,rest.y);
  let melt=alpineGrain(q*vec2f(.46,.27));
  let pressure=alpineGrain(vec2f(.23*rest.x-.31*rest.z,.53*q.y+.26*q.x)+melt*.37);
  let drip=q.x+.17*q.y+.39*melt+.18*pressure;
  let flutes=alpineGrain(vec2f(3.77*drip,.89*q.y)+pressure*.49);
  let bands=alpineGrain(vec2f(.56*q.x,3.21*(q.y+.15*rest.x)+pressure+1.47*melt));
  let pores=alpineGrain(q*11.+.82*flutes)*(1.-smoothstep(.028,.139,scale));
  let split=abs(flutes+.24*pressure+.41*pores);
  let crack=(1.-smoothstep(.006,.052+.28*scale,split))*smoothstep(-.31,.26,melt)
    *(1.-smoothstep(.08,.31,scale));
  let veil=clamp(.86+.64*flutes+.42*pressure+.24*bands+.52*pores,.19,1.42);
  let rim=1.-smoothstep(.01,.13,abs(split-.11));
  let rime=smoothstep(.31,.67,.82*melt+.47*flutes+.38*bands+.22*rim+.36*pores);
  let deep=1.-smoothstep(.14,1.66,p.y+.68*pressure+.36*bands);
  let scatter=vec3f(.003,.086,.174)+vec3f(.007,.166,.176)*relief.x;
  let face=mix(c*veil+vec3f(.29,.37,.43)*rime,scatter,.78*deep);
  let dry=face*(1.-crack*vec3f(.41,.28,.19))+.023*rim*relief.x;
  let rift=alpineGrain(vec2f(.84*drip,.065*rest.y)+.23*pressure+.19*flutes);
  let fracture=smoothstep(.21,.48,rift+.13*bands+.17*pores);
  let shadow=1.-.67*fracture*(1.-smoothstep(5.,13.,p.y));
  return arcticAir(p,eye,dry*shadow);
}`,[details])

export function fjordMaterial(glacier:boolean){
  const mat=new MeshBasicNodeMaterial({side:DoubleSide,fog:false})
  mat.colorNode=(glacier?ice:granite)({p:positionWorld,eye:cameraPosition,c:attribute('color','vec3'),
    relief:attribute('relief','vec3'),...(glacier?{rest:attribute('position','vec3')}:{})}) as Node<'vec3'>
  return mat
}
