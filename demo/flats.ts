import {panorama} from './panorama'
import {BufferAttribute,Color,DoubleSide,Mesh,MeshBasicNodeMaterial,PlaneGeometry,Vector3 as V,type Node,type Scene} from 'three/webgpu'
import {attribute,cameraPosition,mix,normalWorld,positionGeometry,positionWorld,texture,uniform,varying,vec2,vec3,wgslFn} from 'three/tsl'
import {ImprovedNoise} from 'three/addons/math/ImprovedNoise.js'
import {createCoast,createOceanSky} from '../src'
import {createVesselReflection} from '../src/spectral/reflection'
import {frothTexture} from '../src/spectral/froth'
import {Batch} from './assets-geometry'
import {loadSand} from './materials/bay-maps'
import {outcrop} from './outcrop'
import type {Runtime} from './runtime'

const sun=new V(-.67,.093,-.86).normalize()
const noise=new ImprovedNoise()
const {max,min,sin,cos,exp}=Math
const bell=(x:number)=>exp(-x*x)
const slip=9,moorX=3,moorZ=-1.5-slip
function sand(x:number,worldZ:number){
  const z=worldZ+slip
  const u=x+.47*z+1.66*sin(z*.35)+1.3*sin(x*.22+z*.38)
  const v=z+.24*x
  const shoals=.24*cos(1.21*v+sin(.46*x)+.28*cos(.81*x))+.081*cos(2.16*v+.7*x)
  const cut=1.25*bell((u+4)/1.55)+.82*bell((u-5+.7*sin(z*.53))/1.1)
  const delta=sin(.49*x+z*.48)
  // Shallow drainage fans split off the main runnel. Feather both ends
  // into the bars and keep an undisturbed grounding patch under the hull.
  const fan=(u+4)*.54+1.3*sin(.56*z)+.36*sin(1.61*z+.27*x)
  const veins=(.24*bell((fan-2.7)/.46)+.15*bell((fan-4.2-.43*cos(z))/.28))*bell(z/8)
  const flats=.131*(z-1)+.67*bell((z+5)/7)+shoals*bell(z/13)-cut*.79-veins+
    .24*noise.noise(x*.19,z*.25,3)+.044*noise.noise(x*.63,z*.89,1)+.11*delta
  // Shallow, nearly level crown under the keel.
  const r=Math.hypot((x-moorX)/2.56,(worldZ-moorZ-.34*(x-moorX))/1.35)
  return flats+(.42-flats)*bell(r**5)
}

function bed(x:number,worldZ:number){
  const z=worldZ+slip
  const rib=x-.51*z+.46*noise.noise(x*.33,z*.3,7)
  const crag=1.18*noise.noise(rib*.53,z*.26,15)+.52*noise.noise(rib*1.6,z*.74,7)+.19*noise.noise(x*3.2,z*3.2,8)
  const cape=6-.073*(x+20-.29*z)**2-.034*(z+7)**2
  const cliff=7-.045*(x-23+.24*z)**2-.039*(z+9)**2
  const tooth=2.1-.75*(rib-14)**2-.16*(z+13)**2
  const spur=.98-.34*(rib+9)**2-.07*(z+1)**2
  const pool=Math.hypot(x+4-.45*z,1.24*(z-4))
  const rim=.68-1.21*(pool-2.16)**2
  const ledge=.86-1.65*(rib+5)**2-1.15*(z-4)**2
  const shelf=.92-1.7*(rib-4.5)**2-.58*(z-6)**2
  return max(sand(x,worldZ)-.97*bell(pool/1.43),max(cape,cliff,tooth,spur,ledge,shelf)+crag,rim+.57*crag)
}

const shoreLight=(scan:boolean)=>wgslFn(`fn flatLight(p:vec3f,n:vec3f,eye:vec3f,sun:vec3f,wet:f32,depth:f32,
    residue:f32,horizon:vec3f,keel:f32,mask:vec2f,map:texture_2d<f32>,smp:sampler${scan?',albedo:texture_2d<f32>,bump:texture_2d<f32>,linear:sampler':''})->vec3f{
  let a=mineral(p*.18,n,map,smp);
  let b=mineral(p*.71,n,map,smp);
  let c=mineral(p*3.1,n,map,smp);
  let grit=textureSample(map,smp,p.xz*9.5);
  let mineralBand=p.y+.16*(a.r-.5)+.08*b.g+.045*c.r;
  let trace=1.-smoothstep(.008,.05,abs(mineralBand-.93));
  let rock=smoothstep(.04,.24,mask.x+.12*(b.r-.5));
  let grain=.71+.31*b.g+.24*c.r+.36*(grit.y-.5)-.43*grit.b;
  let phase=17.*p.x+55.*p.z+11.*a.g+2.19*b.r;
  let ripple=(sin(phase)+.29*sin(2.*phase))*(1.-smoothstep(.91,3.,fwidth(phase)));
  let film=smoothstep(.015,.83,wet);
  let sand=mix(vec3f(.65,.46,.31),vec3f(.23,.136,.083),.84*film+.16*(1.-smoothstep(.31,1.,mineralBand)));
  let stone=vec3f(.235,.18,.154)*mix(vec3f(.95),coastalBeds(p*.57,n,a,b,c),.46)*(.59+.41*smoothstep(.85,1.43,mineralBand));
  ${scan?`
  // Tidal ripples bend across the grain of the broad bars. Smooth
  // patches coincide with the high, scoured parts of the ridge.
  let uv=p.xz*vec2f(.23,.29)+vec2f(.047*p.z,.054*p.x+.056*sin(.84*p.x+.49*p.z))+.042*(a.rg-.5);
  let grainColor=textureSample(albedo,linear,uv).rgb;
  let relief=textureSample(bump,linear,uv).rg-.5;
  let bedforms=(1.-rock)*smoothstep(.19,.72,.68*a.g+.32*b.g)*(1.-smoothstep(.57,1.8,p.y));
  let gravel=grain*(1.-.43*trace+.061*ripple)*mix(vec3f(1.),vec3f(.49)+grainColor,bedforms);
  let small=vec3f(relief.x,0.,-relief.y)*bedforms;
  let base=mix(sand*gravel,stone,rock);
  let normal=normalize(n+small*1.18+(.05+rock*.56)*vec3f(c.g-.5,b.r-.5,c.r-.5));`:`
  let base=mix(sand*grain*(1.-.43*trace+.093*ripple),stone,rock);
  let normal=normalize(n+(.05+rock*.56)*vec3f(c.g-.5,b.r-.5,c.r-.5));`}
  let ray=normalize(p-eye);
  let light=vec3f(.19,.23,.33)*(.64+.36*n.y)+vec3f(2.65,1.65,.88)*saturate(dot(normal,sun))*mask.y;
  let mirror=reflect(ray,normal);
  let glint=pow(saturate(dot(mirror,sun)),176.)*mask.y;
  let q=p.xz-vec2f(${moorX}.,${moorZ});
  let local=vec2f(q.x+.34*q.y,q.y-.34*q.x);
  ${scan?`
  // Drain the high points first. In the troughs a thin film still
  // reflects the sun while the surrounding sand stays saturated.
  let trough=.14*(b.g-.5)+.29*(.46-grainColor.g)*bedforms+.18*(c.r-.5);
  let pooling=smoothstep(.24,.82,wet+trough);
  let cool=vec3f(.41,.42,.57);
  let warm=vec3f(1.63,.72,.38);
  let sheet=normalize(mix(n,vec3f(0.,1.,0.),.84)+small*.16+.031*vec3f(b.g-.5,0.,c.r-.5));
  let view=saturate(dot(-ray,sheet));
  let f=.023+.94*pow(1.-view,5.);
  let r=reflect(ray,sheet);
  let aligned=saturate(dot(r,sun));
  var reflected=mix(mix(cool,warm,pow(aligned,7.)),horizon,.76);
  // Once the tide leaves the keel the water plane drops below the
  // bank. Intersect the rough film's ray with a tapered hull proxy.
  if(dot(q,q)<49. && r.y>.01){
    let size=vec2f(1.81,.62);
    let o=local/size;
    let d=vec2f(r.x+.34*r.z,r.z-.34*r.x)/size;
    let k=dot(o,d);
    let aa=max(.0001,dot(d,d));
    let disc=k*k-aa*(dot(o,o)-1.);
    let path=(-k-sqrt(max(0.,disc)))/aa;
    let h=p.y+path*r.y-keel;
    let coat=mix(vec3f(.104,.023,.012),vec3f(.29,.183,.084),smoothstep(.34,.43,h));
    let rail=mix(coat,vec3f(.019,.041,.047),smoothstep(.47,.57,h));
    let hull=smoothstep(0.,.23,disc)*smoothstep(-.27,.04,path)*smoothstep(-.03,.11,h)*(1.-smoothstep(.52,.73,h));
    reflected=mix(reflected,rail,hull);
  }
  let sky=reflected*f;
  let sheen=pooling*(1.-smoothstep(.002,.019,depth))*(1.-.91*rock);`:`
  let sheen=film*(1.-smoothstep(.003,.022,depth))*(1.-.73*rock);
  let sky=vec3f(.85,.6,.48)*(.095+1.19*pow(1.-saturate(dot(-ray,n)),4.));`}
  let shadow=1.-smoothstep(.85,1.15,length((local-vec2f(1.56,1.09))/vec2f(2.81,1.62)));
  let contact=1.-smoothstep(.7,1.24,length(local/vec2f(1.74,.76)));
  let wetSand=base*light*(1.-.42*sheen)+sheen*(sky+glint*vec3f(1.75,1.,.54)*(.5+c.g));
  let lace=.45*b.r+.32*c.g+.23*grit.y;
  let pores=1.-smoothstep(.43,.76,grit.x);
  let strand=smoothstep(.37,.61,lace+.18*ripple)*pores;
  let bubbles=(1.-exp(-6.*residue))*strand*(1.-smoothstep(.002,.021,depth));
  let diffuse=mix(wetSand,vec3f(.48,.57,.65)*(.68+.49*mask.y),bubbles);
  let lit=diffuse*(1.-.79*max(.83*shadow,contact)*(1.-smoothstep(.2,.56,depth)));
  return mix(lit,vec3f(.72,.39,.25),1.-exp(-.0027*distance(eye,p)));
}`,[outcrop])

// A flat-bottomed clinker dinghy. Read depth at the mooring in the
// vertex stage so every fitting settles with the keel on the same tick.
function dinghy(coast:ReturnType<typeof createCoast>,map:ReturnType<typeof frothTexture>,high:boolean){
  const hull=new Batch()
  const timber=0x824027
  for(const side of [-1,1]){
    const at=(i:number,t:number)=>{
      const u=i/26,w=(1-u*u)*(.46+.4*u)
      const rake=.31*(1-t)*u**5
      return new V(3.34*(u-.5)-rake,.047*u*u+.56*t+.058*(1-u)**5+.091*t*u*u,side*w*(.45+.65*Math.sqrt(t)))
    }
    for(let i=0;i<26;i++){
      for(const [j,color] of [0x32211b,0x782f20,0xc75232,0xd6b683,0x245052].entries()){
        const t=j/5
        hull.quad(at(i,t),at(i+1,t),at(i+1,t+.2),at(i,t+.2),color)
        hull.rod(at(i,t),at(i+1,t),.009,0x55251c)
      }
      if(i%3===1){
        const rib=(t:number)=>at(i,t).add(new V(0,0,-.038*side))
        hull.rod(rib(.26),rib(.97),.021,timber)
      }
      hull.rod(at(i,1),at(i+1,1),.034,timber)
      hull.quad(at(i,0),at(i+1,0),at(i+1,0).setZ(0),at(i,0).setZ(0),0x442f22)
    }
    // Two rope fenders tied over the gunwale, outside the strakes.
    if(high)for(const i of [6,19]){
      const knot=at(i,1)
      const top=knot.clone().add(new V(.018,-.096,.057*side))
      hull.rod(knot,top,.011,0xc6a475)
      const link=(j:number)=>top.clone().add(new V(.002*j,-.018*j,-side*.004*j))
      for(let j=0;j<10;j++){
        const r=.016+.038*sin(Math.PI*(j+.5)/10)
        hull.rod(link(j),link(j+1),r,j%2?0xb7976a:0x8f7756,r*.95,10)
      }
    }
    for(const i of [4,11,19]){
      const a=at(i,.77)
      hull.quad(a,at(i+2,.77),at(i+2,.77).setZ(0),a.clone().setZ(0),0xc58a56)
    }
  }
  hull.quad(new V(-1.67,.058,-.21),new V(-1.67,.058,.21),new V(-1.67,.618,.51),new V(-1.67,.618,-.51),timber)
  hull.rod(new V(1.36,.044,0),new V(1.716,.773,0),.036,timber,.053)
  hull.rod(new V(1.69,.73,0),new V(1.72,.786,0),.055,0xa68042)
  for(const side of [-1,1]){
    const tip=new V(.46,.66,side*.53)
    hull.rod(new V(-1.38,.48,-side*.22),tip,.025,0xd8a660)
    hull.rod(tip,new V(.98,.7,side*.73),.046,0x7f4025,.069)
    for(const i of [-1.35,-.5,.55]){
      hull.rod(new V(i,.57,side*.5),new V(i,.65,side*.5),.029,0x453226)
    }
  }
  for(let i=0;i<8;i++){
    const a=new V(-1.62,.30,-.34+.085*i),b=a.clone().setX(.73)
    hull.quad(a,b,b.clone().add(new V(0,0,.085)),a.clone().add(new V(0,0,.085)),i%2?0x492f27:0x684132)
  }
  // Two thole pins and a coil of damp line on the middle thwart.
  for(const s of [-1,1]){
    const at=(x:number,y:number)=>new V(x,y,s*.604)
    hull.rod(at(-.32,.538),at(-.32,.694),.017,0x675544)
    hull.rod(at(-.38,.553),at(-.38,.686),.016,0x675544)
  }
  const coil=(a:number)=>{
    const radius=.104+.0021*a
    return new V(-.151+.61*radius*cos(a),.481+.002*a,.124+radius*sin(a))
  }
  if(high)for(let j=0;j<116;j++)hull.rod(coil(j*.25),coil((j+1)*.25),.009,0xb59664,.009,6)
  for(let i=0;i<26;i++){
    const u=i/26
    const point=(t:number)=>new V(1.69+.12*sin(t*2.9),.73-.81*t,.041*sin(t*6))
    hull.rod(point(u),point(u+1/26),.02,0xab8b58)
  }
  const material=new MeshBasicNodeMaterial({side:DoubleSide,vertexColors:true})
  const x=moorX,z=moorZ
  const depth=coast.depthAt(vec2(x,z))
  const afloat=depth.smoothstep(.22,.36)
  const head=(x:number,z:number)=>coast.depthAt(vec2(x,z)).add(bed(x,z))
  const pitch=head(x+.72,z+.24).sub(head(x-.72,z-.24)).mul(.63).clamp(-.12,.12)
  const heel=head(x-.12,z+.34).sub(head(x+.12,z-.34)).clamp(-.15,.15)
  const p=positionGeometry
  const roll=heel.mul(afloat).add(afloat.oneMinus().mul(.106))
  const lift=depth.sub(.27).max(-.054).add(roll.mul(p.z)).add(pitch.mul(afloat).mul(p.x))
  material.positionNode=p.add(vec3(0,lift,roll.mul(p.y).negate()))
  // Local occlusion on the surface, cut off when the keel clears it.
  const gap=positionWorld.xz.sub(vec2(x,z))
  const along=gap.x.add(gap.y.mul(.34)),across=gap.y.sub(gap.x.mul(.34))
  const radius=vec2(along.div(1.89),across.div(.66)).length()
  const shade=radius.smoothstep(.73,1.64).oneMinus().mul(.62)
  const water=coast.mesh.material
  water.colorNode=(water.colorNode as Node<'vec3'>).mul(shade.oneMinus())
  const light=normalWorld.dot(coast.sun).max(0)
  const paint=texture(map,varying(positionGeometry.xy.mul(vec2(1.4,8)))).r
  const wear=texture(map,varying(positionGeometry.xy.mul(vec2(3.1,43)))).g
  const wet=positionGeometry.y.smoothstep(.14,.47)
  const varnish=paint.mul(.61).add(wear.mul(.52)).add(.41).mul(wet.mul(.46).add(.54))
  material.colorNode=vec3(.39,.42,.46).add(vec3(1.42,.79,.36).mul(light)).mul(varnish)
  const boat=new Mesh(hull.geometry(),material)
  boat.position.set(x,bed(x,z),z)
  boat.rotation.y=-.33
  boat.frustumCulled=false
  return boat
}

export function createFlats(scene:Scene,low:boolean,high=!low):Runtime{
  const query=new URLSearchParams(location.search)
  const period=query.has('realtime')?44712:60,fixed=query.has('fixed')
  const lighting={sun:{direction:sun,color:new Color(1.16,.64,.31)},deepColor:new Color(.018,.048,.073),
    scattering:new Color(.093,.147,.153),roughness:.017}
  const sky=createOceanSky(scene,{style:'sunset',lighting})
  const dome=panorama('evening',sun,[1.06,.78,.64],high&&!low)
  dome?.install(sky.mesh.material)
  const coast=createCoast(scene,bed,{quality:low?'low':high?'high':'medium',lighting:{...lighting,environment:dome?.environment??sky.reflection},
    direction:1.32,windSpeed:4.3,swellScale:.19,level:fixed?undefined:{range:2.2,period}})
  const tile=frothTexture(),map=texture(tile)
  const size=low?321:641,step=64/(size-1)
  const geometry=new PlaneGeometry(1,1,size-1,size-1),pos=geometry.attributes.position
  const mask=new Float32Array(size*size*2)
  for(let i=0;i<pos.count;i++){
    const x=(i%size)*step-32,z=Math.floor(i/size)*step-32,h=bed(x,z)
    pos.setXYZ(i,x,h,z)
    mask[2*i]=h-sand(x,z)
    mask[2*i+1]=1
  }
  for(let i=0;i<pos.count;i++){
    const x=i%size,z=Math.floor(i/size)
    for(let j=2;j<18/step;j+=3){
      const u=x+Math.round(j*sun.x),v=z+Math.round(j*sun.z)
      if(u<0||v<0)break
      const block=pos.getY(v*size+u)-pos.getY(i)-j*step*sun.y
      if(block>0)mask[2*i+1]=min(mask[2*i+1],max(0,1-block*12))
    }
  }
  geometry.setAttribute('groundMask',new BufferAttribute(mask,2))
  geometry.computeVertexNormals()
  const material=new MeshBasicNodeMaterial()
  const reflected=positionWorld.sub(cameraPosition).normalize().reflect(
    mix(normalWorld,vec3(0,1,0),.87).normalize())
  const inputs={p:positionWorld,n:normalWorld,eye:cameraPosition,sun:coast.sun,
    wet:varying(coast.wetnessAt(positionWorld.xz)),depth:varying(coast.depthAt(positionWorld.xz)),
    keel:varying(coast.depthAt(vec2(moorX,moorZ)).sub(.27).max(-.054).add(bed(moorX,moorZ))),
    residue:varying(coast.residueAt(positionWorld.xz)),horizon:dome?.environment(reflected)??vec3(.84,.63,.46),
    mask:attribute('groundMask','vec2'),map,smp:map}
  material.colorNode=shoreLight(false)(inputs) as Node<'vec3'>
  const scans=high&&!low?loadSand(maps=>{
    const [albedo,bump]=maps.map(m=>texture(m))
    material.colorNode=shoreLight(true)({...inputs,albedo,bump,linear:albedo}) as Node<'vec3'>
    material.needsUpdate=true
  }):undefined
  const shore=new Mesh(geometry,material),boat=dinghy(coast,tile,high&&!low)
  scene.add(shore,boat)
  // Reflect along the displaced mesh slope. Break up the image with
  // short wind ripples moving independently of the tide.
  const time=uniform(0)
  const wave=texture(tile,positionWorld.xz.mul(.71).add(vec2(.087,-.031).mul(time))).rg.sub(.5)
  const slope=wgslFn(`fn tidalSlope(p:vec3f,chop:vec2f)->vec3f{
    let n=cross(dpdx(p),dpdy(p));
    let tilt=clamp(n.xz*sign(n.y)/max(.000001,abs(n.y)),vec2f(-.12),vec2f(.12));
    let s=tilt+.081*chop;
    return normalize(vec3f(s.x,1.,s.y));
  }`)(positionWorld,wave) as Node<'vec3'>
  const mirror=createVesselReflection(slope,high&&!low&&query.get('reflections')!=='off',.6)
  if(mirror.mirror){
    coast.mesh.add(mirror.mirror.target)
    const gap=positionWorld.xz.sub(vec2(moorX,moorZ))
    const weight=mirror.weight.mul(gap.length().smoothstep(2.21,4).oneMinus())
    const water=coast.mesh.material
    water.colorNode=mix(water.colorNode as Node<'vec3'>,mirror.rgb,weight.mul(.82))
  }
  return {
    ready:Promise.all([scans?.ready,dome?.ready]).then(()=>{}),
    get time(){return coast.time},
    readings:()=>`Open water ${coast.level.toFixed(2)} m · ${fixed?'Fixed':period===60?'60 s cycle':'Real time'}`,
    step:coast.step,splash:coast.splash,boat:()=>null,
    grid:coast.size,transmission:true,reflections:!!mirror.mirror,
    cameraFloor:(x,z)=>max(coast.level+1,bed(x,z)+.68),
    elevation:()=>coast.level,
    update(renderer,_offset,spray,foam){
      time.value=coast.time
      mirror.set(moorX,moorZ,1.24,coast.level,3.34,1.2)
      dome?.update(coast.time)
      sky.update(renderer,coast.time)
      coast.update(renderer,coast.time,{spray,foam:foam*.63})
    },
    dispose(){
      for(const item of [boat,shore]){
        item.removeFromParent()
        item.geometry.dispose()
        item.material.dispose()
      }
      mirror.dispose()
      scans?.dispose();dome?.dispose();coast.dispose();tile.dispose();sky.dispose()
    },
  }
}
