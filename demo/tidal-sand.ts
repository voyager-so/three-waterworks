import { loadGrains } from './materials/bay-maps'
import { backwashLace } from '../src/backwash'
import {
  BackSide, DoubleSide, Mesh, MeshBasicNodeMaterial, PlaneGeometry, SphereGeometry,
  type Node, type Scene, type StorageBufferAttribute,
} from 'three/webgpu'
import { cameraPosition, normalWorld, positionWorld, storage, texture, uint, float, uniform, varying, vertexIndex, wgsl, wgslFn } from 'three/tsl'
import { cove, coveSun, tidalBed } from './tidal-bed'

const common=wgsl(`
fn shoreHash(p:vec2f)->f32{
  var a=fract(p.xyx*vec3f(.103,.107,.113));
  a+=dot(a,a.yzx+31.3);
  return fract((a.x+a.z)*a.y);
}
fn shoreNoise(p:vec2f)->f32{
  let a=floor(p);
  let b=fract(p);
  let f=b*b*(3.-2.*b);
  return mix(mix(shoreHash(a),shoreHash(a+vec2f(1.,0.)),f.x),
    mix(shoreHash(a+vec2f(0.,1.)),shoreHash(a+1.),f.x),f.y);
}
fn archShadow(p:vec3f)->f32{
  let sun=normalize(vec3f(${coveSun.join(',')}));
  // Project the arch and its two shoulders onto the sloping beach.
  let travel=(-4.-p.z)/sun.z;
  let qArch=p+travel*sun;
  let span=abs(qArch.x+.5)/5.5;
  let soffit=1.34+3.61*pow(max(0.,1.-span*span),.78);
  let column=1.-smoothstep(.75,1.8,abs(abs(qArch.x+.5)-5.8));
  let stoneShadow=max(column,smoothstep(soffit-.3,soffit+.3,qArch.y)*(1.-smoothstep(1.,1.28,span)));
  return 1.-.89*stoneShadow*(1.-smoothstep(5.9,6.5,qArch.y))*smoothstep(-.1,.4,travel);
}
fn shoreSky(ray:vec3f)->vec3f{
  let sun=normalize(vec3f(${coveSun.join(',')}));
  let light=saturate(dot(ray,sun));
  let tint=vec3f(1.,.65,.27);
  let base=mix(vec3f(1.33,.835,.48),vec3f(.115,.322,.58),smoothstep(.015,.76,ray.y));
  return base+tint*(1.35*pow(light,16.)+2.4*pow(light,430.));
}
`)

const sky=wgslFn(`fn archSky(p:vec3f,eye:vec3f,t:f32)->vec3f{
  let ray=normalize(p-eye);
  let sun=normalize(vec3f(${coveSun.join(',')}));
  let dotSun=saturate(dot(sun,ray));
  let uv=ray.xz/max(.09,ray.y+.09)+vec2f(.004*t,0.);
  let haze=shoreNoise(uv*1.6);
  let streaks=.55*haze+.26*shoreNoise(uv*4.8)+.13*shoreNoise(uv*13.)+.06*shoreNoise(uv*31.);
  let cover=smoothstep(.52,.76,streaks)*smoothstep(.02,.18,ray.y);
  let cloud=mix(vec3f(1.85,1.38,.98),vec3f(.54,.49,.53),smoothstep(.54,.79,streaks));
  let disc=smoothstep(.99990,.99996,dotSun)*vec3f(25.,16.,7.);
  let light=mix(shoreSky(ray)+disc,cloud,cover*.92);
  let horizon=mix(vec3f(.19,.32,.38),vec3f(.98,.61,.34),pow(dotSun,13.));
  return mix(horizon,light,smoothstep(-.003,.001,ray.y));
}`,[common])

const sand=(scan:boolean)=>wgslFn(`fn wetSand(p:vec3f,eye:vec3f,up:vec3f,moisture:f32,film:vec4f,lace:vec3f,amount:f32,visibility:f32
    ${scan?',grains:texture_2d<f32>,relief:texture_2d<f32>,linear:sampler':''})->vec3f{
  let sun=normalize(vec3f(${coveSun.join(',')}));
  let d=normalize(eye-p);
  let q=p.xz+vec2f(.51,.84)*p.y*smoothstep(.11,.47,1.-up.y);
  let footprint=max(length(dpdx(q)),length(dpdy(q)));
  let wide=shoreNoise(q*.43);
  let folds=shoreNoise(q*2.37);
  let phase=38.*(q.y+.23*q.x+.11*wide+.06*folds)+.83*sin(q.x*3.31);
  let rib=sin(phase)*(1.-smoothstep(.025,.103,footprint));
  let grain=mix(shoreNoise(q*94.),.5,smoothstep(.005,.032,footprint));
  let broken=shoreNoise(q*16.2);
  let pillar=1.-smoothstep(1.68,2.34,min(length(q-vec2f(-6.63,-4.)),length(q-vec2f(5.74,-4.))));
  let stone=max(pillar,smoothstep(.21,.56,1.-up.y+.093*broken));
  let base=mix(vec3f(.28,.174,.1),vec3f(.62,.405,.235),.57*wide+.43*folds);
  // Continue the wet basalt across exposed parts of the hydraulic bed.
  let ledge=shoreNoise(q*5.+vec2f(1.2,7.)*p.y);
  let vein=shoreNoise(vec2f(q.x+q.y,p.y*2.4+ledge*.16)*19.);
  let basalt=vec3f(.154,.136,.107)*(.18+.52*ledge+.37*broken+.74*vein);
  let material=mix(base,basalt,stone);
  ${scan?`
  // Coarser grains remain in streaks at the high water mark. Let
  // capillary water bridge depressions before it covers the ridges.
  let st=q*.275+vec2f(.072*wide,.065*folds);
  let scan=textureSample(grains,linear,st).rgb;
  let reliefXY=textureSample(relief,linear,st).xy*2.-1.;
  let sandGrain=scan*vec3f(1.8,1.77,1.49);
  let albedo=mix(sandGrain*(.68+.49*wide+.25*grain+.1*rib),basalt,stone);
  let small=(1.-stone)*vec3f(reliefXY.x,0.,-reliefXY.y);
  let hollow=(.26-scan.r)*.74;`:`
  let small=vec3f(0.);
  let hollow=0.;
  let albedo=material*(.65+.19*broken+.46*grain+.065*rib);`}
  let current=shoreNoise(q*vec2f(17.,3.6)+vec2f(.72*folds,0.));
  let scour=shoreNoise(q*vec2f(42.,6.)+vec2f(.83*current,0.));
  let wavelet=.36*current+.36*scour+.28*broken-.5;
  let n=normalize(up+.87*small+vec3f(.076*(broken-.5),0.,.056*rib+.055*wavelet));
  let view=saturate(dot(n,d));
  let ray=reflect(-d,n);
  let gloss=pow(saturate(dot(ray,sun)),245.);
  let spec=shoreSky(ray)+vec3f(5.,3.1,1.5)*gloss*select(visibility,1.,visibility<0.);
  let f=.023+.78*pow(1.-view,4.);
  let ao=.72+.28*smoothstep(-.5,.22,p.y);
  let light=select(visibility,archShadow(p),visibility<0.);
  let irradiance=vec3f(.25,.32,.46)+vec3f(2.12,1.41,.73)*light*saturate(dot(sun,n));
  let dry=albedo*irradiance*ao;
  let saturated=dry*vec3f(.429,.41,.39);
  let wet=mix(saturated,mix(dry*vec3f(.6,.59,.57),spec,f*(.7+.24*folds)),stone);
  // Sand retains a patchy film after the sheet retreats. Reflect a
  // softened silhouette of the arch through its drainage ripples.
  let pooling=hollow+.19*(wide-.5)+.13*(folds-.5)+.072*(broken-.5)+.04*rib+.42*wavelet;
  let damp=max(smoothstep(.01,.86,moisture),saturate(film.x+.21*pooling*smoothstep(0.,.23,film.x)));
  let draining=(1.-smoothstep(.018,.063,film.w))*smoothstep(.35,.92,film.x+pooling)*(1.-stone);
  let filmNormal=normalize(mix(up,vec3f(0.,1.,0.),.39)+.26*small+vec3f(.021*(folds-.5)+.15*wavelet,0.,.017*rib+.035*(broken-.5)));
  let reflected=reflect(-d,filmNormal);
  let metres=(p.z+4.)/max(.04,-reflected.z);
  let hit=p+metres*reflected;
  let x=abs(hit.x+.5);
  let arch=1.34+3.61*pow(max(0.,1.-x*x/30.25),.78);
  let jamb=1.-smoothstep(1.,1.98,abs(x-5.8));
  let lintel=smoothstep(arch-.32,arch+.32,hit.y)*(1.-smoothstep(5.3,6.8,x));
  let silhouette=max(jamb,lintel)*(1.-smoothstep(5.6,6.6,hit.y))
    *smoothstep(.08,.45,-reflected.z)*smoothstep(.1,.8,metres);
  let reflectedSky=mix(shoreSky(reflected),vec3f(.038,.055,.077),silhouette);
  let sheen=(.0204+.98*pow(1.-saturate(dot(filmNormal,d)),5.))*(.67+.33*grain);
  let skyFilm=mix(saturated,reflectedSky,sheen);
  let soaked=mix(mix(dry,wet,damp),skyFilm,draining);
  let residue=lace.x*(1.-smoothstep(.016,.042,film.w))*(1.-stone);
  let foam=mix(vec3f(.37,.51,.59),vec3f(1.27,1.21,1.08),light)*lace.y;
  let color=mix(soaked,foam,saturate(residue*amount));
  return mix(color,vec3f(.58,.507,.495),smoothstep(19.,74.,length(p-eye)));
}`,[common])

export function createIntertidal(scene:Scene,film:StorageBufferAttribute,labels:StorageBufferAttribute,pores:StorageBufferAttribute,
  high=false,sunAt?:(p:Node<'vec3'>)=>Node<'float'>){
  const {width,height,dx}=cove
  const t=uniform(0),amount=uniform(1)
  // Surround the exact solver lattice by a coarser apron. The first
  // outside vertices meet the physical edge with no duplicate triangles.
  const rim=24,stride=width+2*rim,rows=height+2*rim
  const geometry=new PlaneGeometry(1,1,stride-1,rows-1).rotateX(-Math.PI/2)
  const points=geometry.attributes.position
  function extend(i:number,n:number){
    const u=i-rim
    const d=u-Math.max(0,Math.min(n-1,u))
    return (u+.5-n*.5)*dx+d*Math.abs(d)*.092
  }
  for(let i=0;i<points.count;i++){
    const x=extend(i%stride,width),z=extend(Math.floor(i/stride),height)
    const h=tidalBed(Math.max(-17.2,Math.min(17.2,x)),Math.min(z,16))
    const dunes=Math.max(0,z-13)*(.12+.06*Math.sin(x*.43+z*.31))
    points.setXYZ(i,x,h+dunes-.004,z)
  }
  geometry.computeVertexNormals()
  const floor=new MeshBasicNodeMaterial({side:DoubleSide})
  const index=uint(vertexIndex)
  const ix=float(index.mod(uint(stride))).sub(rim).clamp(0,width-1)
  const iz=float(index.div(uint(stride))).sub(rim).clamp(0,height-1)
  const cell=uint(iz.mul(width).add(ix))
  const history=varying(storage(film,'vec4').toReadOnly().element(cell))
  const drift=varying(storage(labels,'vec4').toReadOnly().element(cell).yz)
  const lace=backwashLace(positionWorld.xz,history,drift)
  const moisture=varying(storage(pores,'float').toReadOnly().element(cell).sqrt())
  const visibility=sunAt?.(positionWorld)??float(-1)
  const inputs={visibility,moisture,p:positionWorld,eye:cameraPosition,up:normalWorld,film:history,lace,amount}
  floor.colorNode=sand(false)(inputs) as Node<'vec3'>
  const scans=high?loadGrains(([albedo,bump])=>{
    const grains=texture(albedo)
    floor.colorNode=sand(true)({...inputs,grains,linear:grains,relief:texture(bump)}) as Node<'vec3'>
    floor.needsUpdate=true
  }):undefined
  const ground=new Mesh(geometry,floor)
  ground.name='Intertidal sand'
  const dome=new MeshBasicNodeMaterial({side:BackSide,depthWrite:false})
  dome.colorNode=sky({p:positionWorld,eye:cameraPosition,t}) as Node<'vec3'>
  const vault=new Mesh(new SphereGeometry(370,48,24),dome)
  vault.name='Cove sky'
  vault.renderOrder=-2000
  scene.add(vault,ground)
  return {
    sky:dome,
    ready:scans?.ready,
    update(time:number,foam=1){t.value=time;amount.value=foam},
    dispose(){
      scans?.dispose()
      for(const mesh of [ground,vault]){
        mesh.removeFromParent()
        mesh.material.dispose()
        mesh.geometry.dispose()
      }
    }
  }
}
