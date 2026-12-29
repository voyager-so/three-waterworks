import {panorama} from './panorama'
import {escarpment} from './escarpment'
import {createPlants} from './plants'
import {BufferAttribute,Color,Mesh,MeshBasicNodeMaterial,PlaneGeometry,Vector3,type Node,type Scene} from 'three/webgpu'
import {attribute,cameraPosition,normalWorld,positionWorld,texture,texture3D,uniform,varying,wgslFn} from 'three/tsl'
import {ImprovedNoise} from 'three/addons/math/ImprovedNoise.js'
import {createCoast,createOceanSky} from '../src'
import {frothTexture} from '../src/spectral/froth'
import {noiseVolume} from '../src/noise-volume'
import {outcrop} from './outcrop'
import {shingle} from './bay-pebbles'
import {loadPebbles} from './materials/bay-maps'
import {beachMaps,parameters,sediment} from './materials/bay-sand'
import {bayReef,boulderBed} from './bay-reef'
import {bayScatter} from './bay-scatter'
import type {Runtime} from './runtime'

const noise=new ImprovedNoise()
const sun=new Vector3(.36,.51,-.93).normalize()
function beach(x:number,z:number){
  const u=z-9+.009*Math.min(900,x*x)+.72*Math.sin(.38*x)
  return u*(u<0?.149:.162)+.082*noise.noise(x*.35,z*.47,14)+.19*noise.noise(x*.12,z*.18,5)
}

// Faulted rock ribs run obliquely out of the left point.
export function bed(x:number,z:number){
  const sand=beach(x,z)
  const rib=x-z*.32+noise.noise(x*.22,z*.15,1)*.9
  const crag=1.1*noise.noise(rib*.62,z*.18,15)+.47*noise.noise(rib*1.2,z*.53,3)
    +.19*noise.noise(x*2.7,z*1.9,7)+.12*noise.noise(x*5,z*4,13)
  const point=5.46-.058*(x+24-z*.28)**2-.014*(z-6)**2+1.8*noise.noise(x*.17,z*.14,7)
  const far=7.51-.062*(x-28)**2-.018*(z-7)**2+2*noise.noise(x*.16,z*.14,12)
  // Ease the relief at the foot of the shelf. Narrow channels below
  // the cell spacing trap isolated wedges of water on the bank.
  const shelf=1.2-.082*(x+12-z*.27)**2-.05*(z-4)**2
  const ledge=shelf+crag*(.21+.79*Math.min(1,Math.max(0,shelf)))
  const rock=1.05-.23*(x-7-z*.21)**2-.13*(z+2)**2
  const spur=.46-.46*(x-9-z*.26)**2-.094*(z-1)**2
  const stack=.43-.73*(x-9-z*.32)**2-.21*(z-6)**2
  const toe=.12-.41*(x+9)**2-.27*(z-10)**2
  return Math.max(sand,boulderBed(x,z),ledge,Math.max(point,far,rock,spur,stack,toe)+crag)
}

const ground=(scan:boolean,high=false)=>wgslFn(`fn bayGround(p:vec3f,n:vec3f,eye:vec3f,key:vec3f,wet:f32,air:f32,
    depth:f32,t:f32,natural:f32,mask:vec2f,shade:texture_2d<f32>,filterMap:sampler,map:texture_2d<f32>,smp:sampler${scan?parameters:''}${high?',sandColor:texture_2d<f32>,sandBump:texture_2d<f32>':''})->vec3f{
  let v=normalize(eye-p);
  let a=mineral(p*.115,n,map,smp);
  let b=mineral(p*.57,n,map,smp);
  let c=mineral(p*2.46,n,map,smp);
  let fleck=textureSample(map,smp,p.xz*7.61);
  let film=smoothstep(.008,.69,wet);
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
  let pale=mix(vec3f(.66,.446,.255),vec3f(.56,.472,.375),natural);
  let dark=mix(vec3f(.18,.112,.062),vec3f(.215,.175,.139),natural);
  let plain=mix(mix(pale,dark,max(film,.57*damp)),mix(pale,vec3f(.59,.554,.453),.61),smoothstep(.006,.31,depth))*
    mix(grain,1.,.31*smoothstep(.03,.32,depth))*(1.-wrack+.16*ripple*(1.-film)*smoothstep(.11,.68,a.r));

  ${scan?sediment(high):`
  let sandNormal=vec3f(0.);
  let gravel=0.;
  let sand=plain;`}

  let algae=band*smoothstep(.23,.53,tide)*smoothstep(.29,.69,.51*b.g+.49*c.g);
  let dry=vec3f(.242,.205,.176)*coastalBeds(p,n,a,b,c);
  let stone=mix(dry,dry*vec3f(.47,.98,.22),algae)*(1.-.64*max(band,.81*film));
  let foliage=smoothstep(2.63,3.89,p.y+1.26*a.r+.48*b.r+1.85*n.y-2.43)*smoothstep(.28,.79,n.y);
  let turf=mix(vec3f(.073,.099,.027),vec3f(.32,.258,.084),a.g)*(.28+1.32*b.g)*grain;
  let headland=smoothstep(12.,16.,abs(p.x))*smoothstep(.21,.85,mask.x);
  let granite=mix(stone*mix(vec3f(1.),vec3f(.65,.71,.68),headland),turf,foliage);
  let rock=smoothstep(.01,.23,mask.x+.13*(b.g-.5));
  let diffuse=mix(mix(sand,turf,smoothstep(1.55,2.67,tide+.63*a.r)),granite,rock);
  let normal=normalize(n+(1.-rock)*sandNormal+rock*.46*vec3f(c.r-.5,b.g-.5,c.g-.5));
  let irradiance=vec3f(.27,.31,.35)*(.68+.32*n.y)*(.58+.42*mask.y)+
    vec3f(2.02,1.81,1.49)*max(0.,dot(normal,key))*mask.y;
  let bed=textureSample(shade,filterMap,(p.xz+vec2f(11.,-4.))*vec2f(44./1024.,44./512.)).rg;
  // Rills narrow and break apart as the film dries. Immersion shades
  // the sand first. Only exposed grains reflect the sky directly.
  let exposed=1.-smoothstep(.003,.018,depth);
  let runoff=textureSample(map,smp,p.xz*vec2f(.83,.115)+.05*b.rg).r-.5;
  let reach=smoothstep(.0002,.008,depth)*(1.-smoothstep(.009,.031,depth));
  let pooling=smoothstep(.5,.89,wet+.24*runoff+.38*(bed.g-.41));
  let rill=smoothstep(.29,.86,bed.g+.27*runoff)*pooling;
  let fresh=smoothstep(.57,.99,wet)*exposed;
  let stream=textureSample(map,smp,p.xz*vec2f(2.7,1.44)+vec2f(0.,.49*t)+.08*c.rg).rg-.5;
  let slope=mix(normal,vec3f(.11*stream.x,1.,.13*stream.y+.06),.79*rill);
  let surface=normalize(slope);
  let ray=reflect(-v,surface);
  let fresnel=.018+.89*pow(1.-saturate(dot(surface,v)),5.);
  let glint=pow(saturate(dot(ray,key)),374.)*(.75+1.33*c.r);
  let mirror=mix(vec3f(.8,.87,.85),vec3f(.39,.55,.59),smoothstep(.05,.79,ray.y));
  let sheen=exposed*pooling*(fresnel*mirror*(.31+1.62*rill)+glint*mask.y);
  // The maximum run-up is the steep change in saturation where the
  // last sheet soaked in. Pin a broken strand there while the return
  // flow picks up strings of bubbles in the drainage channels.
  let boundary=wet+.14*runoff+.12*(b.r-.5)+.082*(fleck.g-.5);
  let retreat=1.-smoothstep(.014,.117,abs(boundary-.39));
  let depthEdge=1.-smoothstep(.001,.008,abs(depth-.01));
  let streamers=rill*fresh*smoothstep(.43,.71,bed.g+.32*stream.x+.18*stream.y);
  let strandline=max(retreat*exposed,.57*depthEdge)*smoothstep(.06,.24,wet);
  let trailing=saturate(strandline+.83*streamers)*smoothstep(.004,.086,air);
  // Stranded bubbles stop with the draining film. Break up each
  // thread into beads, with the last few pinned in hollows.
  let strand=abs(.49*b.y+.29*c.r+.22*(.5+runoff)-.5);
  let rim=1.-smoothstep(.008,.058,strand+.038*(fleck.y-.5));
  let beads=.54*c.y+.46*fleck.r+.21*(fleck.a-fleck.b);
  let residue=max(film*fresh*smoothstep(.013,.22,air)*rim*.6,trailing)*(1.-.8*rock)*
    smoothstep(.44,.71,beads+.26*air+.21*(a.r-.5))*(.63+.31*fleck.a-.39*fleck.b);
  let contact=bed.r*(1.-.37*reach-.25*rill*exposed-.17*fresh);
  let lit=mix(contact*diffuse*irradiance+film*film*sheen*(1.-.85*rock)*(1.-.34*gravel)*smoothstep(-.08,.18,p.y)+rock*max(band,film)*(.012+.23*glint)*max(n.y,.04),vec3f(.82,.88,.91)*grain,residue);
  return mix(lit,vec3f(.64,.81,.99),1.-exp(-.00076*length(eye-p)));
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

// Fair-weather cumulus over the bay. Measure distance in cloud-base
// heights. The reflected cone only resolves the broad areas of cover.
const cumulus=(mirror:boolean)=>wgslFn(`fn bayCumulus(ray:vec3f,air:vec3f,sun:vec3f,key:vec3f,t:f32,
    volume:texture_3d<f32>,smp:sampler)->vec3f{
  let y=max(0.,ray.y);
  let slant=inverseSqrt(y*y+.0016);
  let clear=air*mix(vec3f(.84,.91,1.),vec3f(.43,.73,1.1),smoothstep(.0,.26,y));
  let wind=vec3f(.28-.0023*t,.12,.084-.0011*t);
  ${mirror?`
  let origin=ray*slant;
  let mist=vec3f(.41,.55,.71);
  let body=textureSampleLevel(volume,smp,origin*.158+wind,0.);
  let coverage=smoothstep(.41,.77,body.r+.26*(body.a-.5));
  let aligned=saturate(dot(ray,sun));
  let glare=key*(18.*pow(aligned,1563.)+.84*pow(aligned,83.));
  let dome=mix(clear,mist,coverage*.51*smoothstep(.01,.23,y));
  return dome*vec3f(.63,.73,.68)+glare;`:`
  let disc=smoothstep(.99994,.999977,dot(ray,sun));
  let sky=clear+52.*disc*key;
  if(ray.y<.014){return sky;}
  // Sample at fixed radial distances. Uniform height slices streak
  // horizontally when the ray grazes the base of the cloud layer.
  let offset=textureSampleLevel(volume,smp,ray*1.31+wind,0.).rgb-.5;
  let detailUV=textureSampleLevel(volume,smp,ray*6.75+wind,0.).rgb-.5;
  let drift=wind+.043*offset+.014*detailUV;
  let step=log(1.56)/32.;
  let start=ceil(log(slant)/step);
  var light=vec3f(0.);
  var trans=1.;
  for(var j=0;j<32;j++){
    let radius=exp((start+f32(j))*step);
    let h=(radius/slant-1.)/.56;
    let q=ray*(.127*radius)+drift;
    let a=textureSampleLevel(volume,smp,q,0.);
    let cover=a.r+.43*(a.a-.5)+.16*(a.g-.5);
    let boundary=.574+.29*h*h+.17*(1.-smoothstep(0.,.12,h));
    if(cover<boundary-.18){continue;}
    let detail=textureSampleLevel(volume,smp,q*4.7,0.);
    let rho=smoothstep(-.052,.081,cover-boundary+.19*(detail.g-.5)+.09*(detail.b-.67));
    let layer=smoothstep(0.,.086,h)*(1.-smoothstep(.79,1.,h));
    let opacity=1.-exp(-.28*slant*rho*layer);
    let lit=textureSampleLevel(volume,smp,q+.032*sun,0.);
    let occlusion=saturate(5.*(lit.r+.43*(lit.a-.5)-boundary+.027));
    let skyFill=vec3f(.162,.205,.297)*(.72+.93*h);
    let beam=key*(1.17-.75*occlusion)*(.65+.67*h+.6*(detail.r-.5));
    let colour=skyFill+beam*exp(-2.7*occlusion);
    light+=trans*opacity*colour;
    trans*=1.-opacity;
    if(trans<.014){break;}
  }
  let contrast=smoothstep(.014,.135,y)*exp(-.031*slant);
  return mix(sky,light+trans*sky,contrast);`}
}`)

export function bayLighting(query:URLSearchParams){
  if(query.get('look')!=='natural')return {sun:{direction:sun}}
  return {
    sun:{direction:sun,intensity:.83},
    deepColor:new Color(.021,.062,.088),
    scattering:new Color(.102,.243,.24),
    absorption:new Color(.84,.5,.38),
    roughness:.013,
  }
}

export function createBay(scene:Scene,low=false,explore=false,medium=false):Runtime{
  const terrain=explore?dunes:bed
  const query=new URLSearchParams(location.search)
  const quality=low?'low':medium||query.has('medium')?'medium':query.has('ultra')?'ultra':'high'
  const light=bayLighting(query)
  const sky=createOceanSky(scene,{style:'day',lighting:light})
  // Draw the atmosphere behind opaque terrain before copying the bed.
  sky.mesh.geometry.scale(16,16,16)
  sky.mesh.renderOrder=1000
  const field=noiseVolume(),volume=texture3D(field),clock=uniform(0)
  const cloud=(mirror:boolean)=>{
    const shade=cumulus(mirror)
    return (ray:Node<'vec3'>)=>shade({ray,air:sky.haze(ray),sun:sky.sun,key:sky.sunColor,t:clock,volume,smp:volume}) as Node<'vec3'>
  }
  sky.mesh.material.colorNode=cloud(false)(positionWorld.sub(cameraPosition).normalize())
  const high=quality==='high'||quality==='ultra'
  const dome=panorama('day',sun,[.91,.98,1.06],high)
  dome?.install(sky.mesh.material)
  const stones=shingle(terrain,high)
  const coast=createCoast(scene,stones.height,{lighting:{absorption:new Color(1.14,.39,.27),
      deepColor:new Color(.004,.037,.072),scattering:new Color(.019,.25,.237),foam:.63,...light,
      environment:dome?.environment??cloud(true)},
    shorebreak:true,barrel:high&&query.get('barrel')!=='0',
    quality,swellScale:1.11,direction:1.92,windSpeed:9.4,
    spectrum:query.has('spectrum')?{windSpeed:9,size:128,fetch:60000}:undefined})
  // The plunging lip stacks several curtains of spray at eye level.
  const mist=coast.spray.material
  if(low&&mist.opacityNode)mist.opacityNode=(mist.opacityNode as Node<'float'>).mul(.79)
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
      if(u<0||u>=size||v<0||v>=size)break
      const block=pos.getY(v*size+u)-pos.getY(i)-j*sun.y/7
      if(block>0)mask[2*i+1]=Math.min(mask[2*i+1],Math.max(0,1-block*13))
    }
  }
  const scatter=bayScatter(terrain,sun,mask,size)
  const plants=createPlants(scene,scatter.plants,{sun,high,density:.0017,clear:0})
  const cliffs=high?escarpment(scene,scatter.plants,sun,terrain):undefined
  const {mesh:gravel,shadows,scan}=stones.draw(coast,tile,sun)
  const shade=texture(shadows)
  scene.add(scatter.mesh,gravel)
  geometry.setAttribute('surfaceMask',new BufferAttribute(mask,2))
  geometry.computeVertexNormals()
  const material=new MeshBasicNodeMaterial()
  const inputs={t:clock,shade,filterMap:shade,p:positionWorld,n:normalWorld,eye:cameraPosition,key:coast.sun,
    natural:query.get('look')==='natural'?1:0,
    depth:varying(coast.depthAt(positionWorld.xz)),
    wet:varying(coast.wetnessAt(positionWorld.xz)),air:varying(coast.residueAt(positionWorld.xz)),
    mask:attribute('surfaceMask','vec2'),map,smp:map}
  material.colorNode=ground(false)(inputs) as Node<'vec3'>
  const shore=new Mesh(geometry,material)
  scene.add(shore)
  const scans=loadPebbles(maps=>{
    scan(maps[0])
    const beachMaterial=new MeshBasicNodeMaterial()
    beachMaterial.colorNode=ground(true,high)({...inputs,...beachMaps(maps)}) as Node<'vec3'>
    shore.material=beachMaterial
    material.dispose()
  },high)
  const rocks=high?bayReef(scene,coast,tile,clock,terrain):undefined
  let warm=false
  return {
    ready:Promise.all([scans.ready,rocks?.ready,dome?.ready,plants.ready,cliffs?.ready]).then(()=>{}),
    shore:{bed:stones.height,sand:beach,rocks:stones.rocks},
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
      cliffs?.update(coast.time)
      plants.update(coast.time)
      clock.value=coast.time
      dome?.update(coast.time)
      sky.update(renderer,coast.time)
      coast.update(renderer,coast.time,{spray,foam})
    },
    cameraFloor:(x,z)=>Math.max(1.35,terrain(x,z)+.54),
    elevation:()=>0,
    dispose(){
      cliffs?.dispose();plants.dispose()
      dome?.dispose();coast.dispose();sky.dispose();field.dispose();tile.dispose();scatter.dispose()
      rocks?.dispose();scans.dispose();shadows.dispose()
      gravel.removeFromParent();gravel.dispose();gravel.material.dispose();gravel.geometry.dispose()
      shore.removeFromParent();geometry.dispose();shore.material.dispose()
    },
  }
}
