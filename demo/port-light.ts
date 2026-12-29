import {panorama} from './panorama'
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicNodeMaterial,
  Color, type Node, Vector3,
} from 'three/webgpu'
import {attribute,cameraPosition,cameraWorldMatrix,positionGeometry,positionWorld,uniform,uv,varying,wgsl,wgslFn} from 'three/tsl'

const helpers=wgsl(`
fn dockGrain(x:vec2f)->f32{
  let s=floor(x);
  let f=fract(x);
  let w=f*f*(3.-2.*f);
  let k=fract(dot(s,vec2f(.113,.1079))+vec4f(0.,.113,.1079,.2209));
  let r=fract(k*(k+32.2)*78.12);
  return mix(mix(r.x,r.y,w.x),mix(r.z,r.w,w.x),w.y);
}
fn lampLight(p:vec3f,n:vec3f,q:vec3f)->f32{
  let d=q-p;
  let r=dot(d,d);
  let lit=saturate(.21+dot(d,n)*inverseSqrt(r+.01));
  return (.23+lit)*max(0.,1./(.42+r)-.026);
}`)

// The same bearing drives the sky disc, water BRDF and blue rim on the quay.
// Only the visible sky and planar reflection resolve individual cloud wisps.
const moon=new Vector3(-.207,.114,-.978).normalize()
const sky=wgsl(`
fn portAir(ray:vec3f,l:vec3f)->vec3f{
  let d=length(ray-l);
  let haze=exp(-9.*abs(ray.y));
  let night=mix(vec3f(.002,.006,.019),vec3f(.054,.078,.123),haze);
  return night+vec3f(.59,.78,1.)*(.0016/(d*d+.002)+.13*exp(-11.*d*d));
}`)
const air=wgslFn(`fn portHaze(ray:vec3f,l:vec3f)->vec3f{return portAir(ray,l);}`,[sky])
const clouds=wgslFn(`fn portSky(p:vec3f,eye:vec3f,t:f32,l:vec3f)->vec3f{
  let ray=normalize(p-eye);
  let d=length(ray-l);
  let width=clamp(length(fwidth(ray)),.0001,.005);
  let disc=1.-smoothstep(.016-width,.016+width,d);
  let uv=ray.xz/max(.04,ray.y+.077)-t*vec2f(.009,.001);
  let warp=vec2f(dockGrain(uv*1.63),dockGrain(uv*1.19+17.));
  var q=uv*vec2f(1.63,1.94)+.56*warp;
  var volume=0.;
  var gain=.426;
  for(var i=0;i<6;i++){
    volume+=gain*dockGrain(q);
    q=mat2x2f(1.73,1.27,-1.27,1.73)*q+warp;
    gain*=.59;
  }
  let cover=smoothstep(.42,.78,volume)*smoothstep(.002,.078,ray.y);
  let silver=vec3f(.68,.82,1.)*(.015+.22*exp(-d*5.))*smoothstep(.33,.52,volume)*
    (1.-smoothstep(.52,.75,volume));
  let vapour=mix(vec3f(.018,.028,.053),vec3f(.004,.009,.022),cover);
  return mix(portAir(ray,l),vapour,.89*cover)+silver*smoothstep(.01,.054,ray.y)
    +vec3f(6.,6.3,6.6)*disc*(1.-.84*cover);
}`,[helpers,sky])

// Project the visible hemisphere onto a tangent plane about the
// moon. Keep the basins fixed to the sphere, independent of camera roll.
const lunar=wgslFn(`fn lunar(p:vec3f,eye:vec3f,l:vec3f,sky:vec3f)->vec3f{
  let ray=normalize(p-eye);
  let d=length(ray-l);
  let width=clamp(length(fwidth(ray)),.0001,.004);
  let r=.013;
  let disc=1.-smoothstep(r-width*.52,r+width*.52,d);
  let right=normalize(cross(l,vec3f(0.,1.,0.)));
  let q=vec2f(dot(ray,right),dot(ray,cross(right,l)))/r;
  let z=sqrt(saturate(1.-dot(q,q)));
  let terrain=q+vec2f(.1,.36)*z;
  let detail=dockGrain(terrain*14.);
  let basin=.64*dockGrain(terrain*2.3+3.)+.25*dockGrain(terrain*5.)+.11*detail;
  let maria=smoothstep(.43,.57,basin);
  let albedo=mix(.32,1.82,maria)*(.8+.42*detail);
  let direct=saturate(dot(vec3f(q,z),vec3f(.39,.12,.913)));
  let face=albedo*(.17+.93*sqrt(direct));
  let glow=vec3f(.55,.74,1.)*(.000058/(d*d+.00039));
  return mix(sky+glow,vec3f(.95,.975,1.)*face+.1*sky,disc);
}`,[helpers])

// The ocean already resolves the short waves and the sharp lunar glints.
// Convolve the wider halo with the geometric swell slope only.
const glitter=wgslFn(`fn portGlitter(p:vec3f,eye:vec3f,l:vec3f)->vec3f{
  let v=normalize(eye-p);
  let h=v+l;
  let face=cross(dpdx(p),dpdy(p));
  let slope=-face.xz*sign(face.y)/max(.0000001,abs(face.y));
  let width=.018;
  let offset=h.xz/max(.04,h.y)+slope;
  let lobe=exp(-.5*dot(offset,offset)/width);
  let grazing=pow(1.-saturate(.5*length(h)),5.);
  let cover=smoothstep(.0,.045,v.y)*(1.-smoothstep(85.,155.,length(p-eye)));
  return vec3f(.73,.84,1.)*(.007/width)*lobe*grazing*cover;
}`)

// Preserve navigation lights and the illuminated wheelhouse while
// letting the exterior enamel fall into the same blue fill as the pier.
export const moonlitPaint=wgslFn(`fn moonlitPaint(rgb:vec3f)->vec3f{
  let lit=smoothstep(.54,1.35,max(rgb.r,max(rgb.g,rgb.b)));
  return rgb*mix(vec3f(.16,.21,.31),vec3f(1.),lit);
}`)

export function harborLight(high=false){
  const dome=panorama('moon',moon,[.036,.055,.098],high)
  const t=uniform(0),l=uniform(moon)
  const lighting={
    sun:{direction:moon,color:new Color(.275,.34,.42)},
    environment:dome?.environment??((ray:Node<'vec3'>)=>air(ray,l) as Node<'vec3'>),
    deepColor:new Color(.001,.003,.009),shallowColor:new Color(.003,.012,.019),
    scattering:new Color(.004,.012,.021),roughness:.049,
  }
  return {lighting,t,dome,glitter:glitter(positionWorld,cameraPosition,l) as Node<'vec3'>,
    sky:(dome?lunar(positionWorld,cameraPosition,l,dome.background):clouds(positionWorld,cameraPosition,t,l)) as Node<'vec3'>}
}

// Four lanterns illuminate the boards. A second, much dimmer blue key keeps
// silhouettes legible on the unlit side of the sheds. Tint > 1 denotes glass.
export function portMaterial(lights:Vector3[]){
  const lamps=lights.map(p=>'lampLight(p,n,vec3f('+p.toArray().map(x=>x.toFixed(3)).join(',')+'))')
  const light=wgslFn(`fn dockColor(p:vec3f,c:vec3f,eye:vec3f,l:vec3f)->vec3f{
    let view=eye-p;
    let dist=length(view);
    let normal=cross(dpdx(p),dpdy(p));
    let n=normal*sign(dot(normal,view))*inverseSqrt(max(1e-18,dot(normal,normal)));
    let scale=length(fwidth(p));
    let dirt=dockGrain(p.xz*1.12+p.y*vec2f(1.74,.63));
    let patina=dockGrain((p.xy+p.z*vec2f(.38,.7))*4.8+dirt*.72);
    let upright=1.-smoothstep(.12,.8,abs(n.y));
    let uv=mix(p.xz,vec2f(p.y,p.x+.8*p.z),upright);
    let fibre=(dockGrain(uv*vec2f(3.8,55.)+patina*2.)-.5)*(1.-smoothstep(.018,.078,scale));
    let washed=smoothstep(.08,.63,p.y+.27*patina-.16*dirt);
    let stain=(.55+.42*dirt+.44*patina+.54*fibre)*(.48+.52*washed);
    let pools=${lamps.join('+')};
    let light=vec3f(1.91,.714,.171)*pools;
    let ambient=vec3f(.027,.05,.102)*(.77+.52*n.y+.12*n.z);
    let rim=vec3f(.124,.175,.26)*saturate(dot(n,l));
    let lit=c*(ambient+rim+light)*stain;
    let haze=1.-exp(-.000118*dist*dist);
    let mist=vec3f(.039,.062,.103);
    let emissive=c.r>1.;
    let window=c.r<4.&&c.g>.3;
    let shade=(.09+.61*dirt*dirt+.21*patina)*(.48+.52*dockGrain(uv*vec2f(.88,13.)));
    let glow=c*select(1.,shade*(1.-.62*haze),window);
    return select(mix(lit,mist,haze),glow*(1.-.67*haze),emissive);
  }`,[helpers])
  const material=new MeshBasicNodeMaterial({side:DoubleSide,fog:false})
  material.colorNode=light({p:positionWorld,c:attribute('color','vec3'),eye:cameraPosition,l:uniform(moon)}) as Node<'vec3'>
  return material
}

/** Tiny halos around the brightest lenses. No lighting or post pass required. */
export function portHalos(points:Vector3[],beacons:Vector3[]){
  const geometry=new BufferGeometry()
  const positions:number[]=[],coords:number[]=[],colors:number[]=[]
  for(const p of [...points,...beacons]){
    const red=beacons.includes(p)
    for(const [x,y] of [[-1,-1],[1,-1],[1,1],[1,1],[-1,1],[-1,-1]]){
      positions.push(...p.toArray())
      coords.push(x,y)
      colors.push(...(red?[1,.012,.001]:[1,.36,.052]))
    }
  }
  geometry.setAttribute('position',new BufferAttribute(new Float32Array(positions),3))
  geometry.setAttribute('uv',new BufferAttribute(new Float32Array(coords),2))
  geometry.setAttribute('glowColor',new BufferAttribute(new Float32Array(colors),3))
  const sprite=wgslFn(`fn portHalo(q:vec2f,p:vec3f,cam:mat4x4f)->vec3f{
    return p+1.13*(cam[0].xyz*q.x+cam[1].xyz*q.y)+cam[2].xyz*.355;
  }`)
  const fade=wgslFn(`fn glowAlpha(q:vec2f)->f32{
    let r=length(q);
    return .36*exp(-6.*r)*(1.-smoothstep(.6,1.,r));
  }`)
  const material=new MeshBasicNodeMaterial({
    transparent:true,depthWrite:false,blending:AdditiveBlending,fog:false,toneMapped:false,
  })
  material.positionNode=sprite({q:uv(),p:positionGeometry,cam:cameraWorldMatrix}) as Node<'vec3'>
  material.opacityNode=fade({q:uv()}) as Node<'float'>
  material.colorNode=attribute('glowColor','vec3')
  const mesh=new Mesh(geometry,material)
  mesh.name='Harbor lantern haze'
  mesh.frustumCulled=false
  return mesh
}

// Intersect water-to-light rays with the actual planked spans. Reuse the
// deck dimensions for the two outer rows of piles beneath each span.
export function pierVisibility(decks:number[][]){
  const tests=decks.map(([x,z,w,d,y])=>{
    const n=Math.ceil(2*w/2.61)
    return `pierShade(p,ray,vec2f(${x},${z}),vec2f(${w},${d}),${y},${2*w/n})`
  })
  const shade=wgslFn(`fn pierVisibility(p:vec3f,lamp:vec3f)->f32{
    let ray=(lamp.xz-p.xz)/max(.1,lamp.y-p.y);
    return ${tests.join('*')};
  }`,[wgsl(`
  fn pierShade(p:vec3f,ray:vec2f,center:vec2f,halfSize:vec2f,y:f32,spacing:f32)->f32{
    let origin=p.xz-center;
    let atDeck=abs(origin+ray*(y-p.y)) - halfSize;
    let edge=max(atDeck.x,atDeck.y);
    let deck=smoothstep(-.08,.08,edge);
    // Nearest post at the crossing of the ray with each row.
    let end=ray*(y+.37-p.y);
    var visibility=deck;
    for(var side=-1.;side<=1.;side+=2.){
      let row=side*(halfSize.y-.071);
      let u=saturate((row-origin.y)/select(.0001,end.y,abs(end.y)>.0001));
      let x=clamp(origin.x+u*end.x,-halfSize.x,halfSize.x);
      let post=round((x+halfSize.x)/spacing)*spacing-halfSize.x;
      let delta=vec2f(post,row)-origin;
      let along=saturate(dot(delta,end)/max(.0001,dot(end,end)));
      visibility*=smoothstep(.14,.32,length(delta-along*end));
    }
    return visibility;
  }`)])
  return (_i:number,p:Node<'vec3'>,lamp:Node<'vec3'>)=>varying(shade(p,lamp) as Node<'float'>)
}
