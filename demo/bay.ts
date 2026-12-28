import {BufferAttribute,Mesh,MeshBasicNodeMaterial,PlaneGeometry,Vector3,type Node,type Scene} from 'three/webgpu'
import {attribute,cameraPosition,normalWorld,positionWorld,texture,varying,wgslFn} from 'three/tsl'
import {ImprovedNoise} from 'three/addons/math/ImprovedNoise.js'
import {createCoast,createOceanSky} from '../src'
import {frothTexture} from '../src/spectral/froth'
import {outcrop} from './outcrop'
import {bayScatter} from './bay-scatter'
import type {Runtime} from './runtime'

const noise=new ImprovedNoise()
const sun=new Vector3(-.82,.65,-.38).normalize()
function beach(x:number,z:number){
  const u=z-9+.009*Math.min(900,x*x)+.72*Math.sin(.38*x)
  return u*(u<0?.149:.162)+.082*noise.noise(x*.35,z*.47,14)+.19*noise.noise(x*.12,z*.18,5)
}

// Faulted rock ribs run obliquely out of the left point.
function bed(x:number,z:number){
  const sand=beach(x,z)
  const rib=x-z*.32+noise.noise(x*.22,z*.15,1)*.9
  const crag=1.1*noise.noise(rib*.62,z*.18,15)+.47*noise.noise(rib*1.2,z*.53,3)
    +.19*noise.noise(x*2.7,z*1.9,7)+.12*noise.noise(x*5,z*4,13)
  const point=5.8-.058*(x+21-z*.28)**2-.014*(z-5)**2+1.8*noise.noise(x*.17,z*.14,7)
  const far=9-.062*(x-27)**2-.018*(z-7)**2+2*noise.noise(x*.16,z*.14,12)
  const shelf=1.2-.082*(x+10-z*.27)**2-.05*(z-4)**2
  const rock=1.34-.23*(x-6-z*.21)**2-.13*(z+2)**2
  const spur=.46-.46*(x-9-z*.26)**2-.094*(z-1)**2
  const reef=.14-.83*(x+4-z*.29)**2-.45*(z-6.3)**2
  const stack=.43-.73*(x-9-z*.32)**2-.21*(z-6)**2
  const toe=.12-.41*(x+9)**2-.27*(z-10)**2
  return Math.max(sand,Math.max(point,far,rock,spur,shelf,reef,stack,toe)+crag)
}

const ground=wgslFn(`fn bayGround(p:vec3f,n:vec3f,eye:vec3f,key:vec3f,wet:f32,air:f32,
    mask:vec2f,map:texture_2d<f32>,smp:sampler)->vec3f{
  let v=normalize(eye-p);
  let a=mineral(p*.115,n,map,smp);
  let b=mineral(p*.57,n,map,smp);
  let c=mineral(p*2.46,n,map,smp);
  let fleck=textureSample(map,smp,p.xz*7.61);
  let film=smoothstep(.018,.85,wet);
  let tide=p.y+.19*(a.x-.5)+.12*(b.g-.5)+.067*(c.r-.5);
  let damp=1.-smoothstep(.16,.54,tide);
  let band=1.-smoothstep(.26,.77,tide);
  let grain=.98+.19*(a.x-.5)+.24*(b.x-.5)+.24*(c.x-.5)-.14*c.z+.55*(fleck.r-.5)-.42*fleck.b+.26*fleck.a;

  // Oblique wind ripples fade under the swash. Iron-rich sediment left
  // by older tides follows the contours rather than the ripple direction.
  let phase=28.*p.z+9.*p.x+8.*a.g+1.14*b.g;
  let ripple=(sin(phase)+.33*sin(2.*phase))*(1.-smoothstep(.65,3.,fwidth(phase)));
  let line=1.-smoothstep(.009,.058,abs(tide-.59));
  let wrack=line*.43*smoothstep(.23,.71,c.r)+.11*damp+.08*(1.-smoothstep(.015,.057,abs(tide-.44)));
  let sand=mix(vec3f(.66,.446,.255),vec3f(.264,.162,.086),max(film,.57*damp))*
    grain*(1.-wrack+.16*ripple*(1.-film)*smoothstep(.11,.68,a.r));

  let algae=band*smoothstep(.23,.53,tide)*smoothstep(.29,.69,.51*b.g+.49*c.g);
  let dry=vec3f(.242,.205,.176)*coastalBeds(p,n,a,b,c);
  let stone=mix(dry,dry*vec3f(.47,.98,.22),algae)*(1.-.64*max(band,.81*film));
  let foliage=smoothstep(2.63,3.89,p.y+1.26*a.r+.48*b.r+1.85*n.y-2.43)*smoothstep(.28,.79,n.y);
  let turf=mix(vec3f(.073,.099,.027),vec3f(.32,.258,.084),a.g)*(.28+1.32*b.g)*grain;
  let granite=mix(stone,turf,foliage);
  let rock=smoothstep(.01,.23,mask.x+.13*(b.g-.5));
  let diffuse=mix(mix(sand,turf,smoothstep(1.55,2.67,tide+.63*a.r)),granite,rock);
  let normal=normalize(n+rock*.46*vec3f(c.r-.5,b.g-.5,c.g-.5));
  let irradiance=vec3f(.36,.41,.51)*(.74+.26*n.y)*(.68+.32*mask.y)+
    vec3f(1.31,1.16,.97)*max(0.,dot(normal,key))*mask.y;
  let fresnel=.035+.74*pow(1.-saturate(dot(n,v)),4.);
  let glint=pow(saturate(dot(reflect(-v,normal),key)),162.)*(.14+.27*c.r);
  let sheen=vec3f(.66,.85,1.)*fresnel+glint*mask.y*smoothstep(.75,.98,wet)*(.14+.49*fleck.x);
  let lace=abs(.65*a.y+.35*b.r-.5);
  let rim=(1.-smoothstep(.004,.056,lace+.048*(c.y-.5)));
  let residue=film*smoothstep(.04,.68,air)*rim*(1.-.8*rock);
  let lit=mix(diffuse*irradiance+film*film*sheen*(1.-.85*rock)*smoothstep(-.08,.18,p.y)+rock*max(band,film)*(.012+.23*glint)*max(n.y,.04),vec3f(.82,.88,.91)*grain,residue);
  return mix(lit,vec3f(.64,.81,.99),1.-exp(-.0017*length(eye-p)));
}`,[outcrop])

// A low ridge closes the inland view from eye height. Stay on the
// dry side of the swash and blend into the existing rocky points.
function dunes(x:number,z:number){
  if(z<=16)return bed(x,z)
  const crest=23+1.5*Math.sin(.47*x)
  const height=3.6+1.25*Math.cos(.37*x)+2.5*noise.noise(.17*x,.16*z,17)
  const rise=Math.max(0,1-((z-crest)/7)**2)*Math.min(1,(z-16)/3)
  return Math.max(bed(x,z),beach(x,z)+height*rise*rise)
}

export function createBay(scene:Scene,low=false,explore=false):Runtime{
  const terrain=explore?dunes:bed
  const light={sun:{direction:sun}}
  const sky=createOceanSky(scene,{style:'day',lighting:light})
  const query=new URLSearchParams(location.search)
  const coast=createCoast(scene,terrain,{lighting:{...light,environment:sky.haze},
    quality:low?'low':query.has('medium')?'medium':'high',swellScale:1.04,direction:1.43,
    spectrum:query.has('spectrum')?{windSpeed:9,size:128,fetch:60000}:undefined})
  const tile=frothTexture(),map=texture(tile)
  const size=513,geometry=new PlaneGeometry(1,1,size-1,size-1)
  const pos=geometry.attributes.position
  const mask=new Float32Array(size*size*2)
  function axis(i:number){
    const x=(i-256)/7
    return x+Math.sign(x)*.06*Math.max(0,Math.abs(x)-25)**3
  }
  for(let i=0;i<pos.count;i++){
    const x=axis(i%size),z=axis(Math.floor(i/size)),h=terrain(x,z)
    pos.setXYZ(i,x,h,z)
    mask[2*i]=h-beach(x,z)
    mask[2*i+1]=1
  }
  // Sun visibility baked once in heightfield space.
  for(let i=0;i<pos.count;i++){
    const x=i%size,z=Math.floor(i/size)
    for(let j=2;j<108;j+=2){
      const u=x+Math.round(j*sun.x),v=z+Math.round(j*sun.z)
      if(u<0||v<0)break
      const block=pos.getY(v*size+u)-pos.getY(i)-j*sun.y/7
      if(block>0)mask[2*i+1]=Math.min(mask[2*i+1],Math.max(0,1-block*13))
    }
  }
  const scatter=bayScatter(terrain,sun,mask,size)
  scene.add(scatter.mesh)
  geometry.setAttribute('surfaceMask',new BufferAttribute(mask,2))
  geometry.computeVertexNormals()
  const material=new MeshBasicNodeMaterial()
  material.colorNode=ground({p:positionWorld,n:normalWorld,eye:cameraPosition,key:coast.sun,
    wet:varying(coast.wetnessAt(positionWorld.xz)),air:varying(coast.residueAt(positionWorld.xz)),
    mask:attribute('surfaceMask','vec2'),map,smp:map}) as Node<'vec3'>
  const shore=new Mesh(geometry,material)
  scene.add(shore)
  let warm=false
  return {
    shore:{bed:terrain,sand:beach,rocks:scatter.rocks},
    async sampleWater(renderer,x,z){return (await coast.sample(renderer,[{x,z}]))[0]?.height},
    grid:coast.size,transmission:true,reflections:false,boat:()=>null,
    get time(){return coast.time},
    prepare(renderer){
      if(!warm){
        for(let i=0;i<100;i++)coast.step(renderer,.05)
        warm=true
      }
    },
    step:coast.step,splash:coast.splash,
    update(renderer,_phase,spray,foam){
      sky.update(renderer,coast.time)
      coast.update(renderer,coast.time,{spray,foam})
    },
    cameraFloor:(x,z)=>Math.max(1.35,terrain(x,z)+.54),
    elevation:()=>0,
    dispose(){
      coast.dispose();sky.dispose();tile.dispose();scatter.dispose()
      shore.removeFromParent();geometry.dispose();material.dispose()
    },
  }
}
