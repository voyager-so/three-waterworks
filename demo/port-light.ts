import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicNodeMaterial,
  type Node, type Vector3,
} from 'three/webgpu'
import {attribute,cameraPosition,cameraWorldMatrix,positionGeometry,positionWorld,uv,wgsl,wgslFn} from 'three/tsl'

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

// Four lanterns illuminate the boards. A second, much dimmer blue key keeps
// silhouettes legible on the unlit side of the sheds. Tint > 1 denotes glass.
export function portMaterial(lights:Vector3[]){
  const lamps=lights.map(p=>'lampLight(p,n,vec3f('+p.toArray().map(x=>x.toFixed(3)).join(',')+'))')
  const light=wgslFn(`fn dockColor(p:vec3f,c:vec3f,eye:vec3f)->vec3f{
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
    let ambient=vec3f(.092,.154,.296)*(.77+.52*n.y+.12*n.z);
    let rim=vec3f(.175,.178,.212)*saturate(dot(n,vec3f(-.46,.5,-.73)));
    let lit=c*(ambient+rim+light)*stain;
    let haze=1.-exp(-.000118*dist*dist);
    let mist=vec3f(.119,.151,.234);
    let emissive=c.r>1.;
    let window=c.r<4.&&c.g>.3;
    let shade=.25+.64*dirt+.23*patina;
    let glow=c*select(1.,shade*(1.-.62*haze),window);
    return select(mix(lit,mist,haze),glow*(1.-.67*haze),emissive);
  }`,[helpers])
  const material=new MeshBasicNodeMaterial({side:DoubleSide,fog:false})
  material.colorNode=light({p:positionWorld,c:attribute('color','vec3'),eye:cameraPosition}) as Node<'vec3'>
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
