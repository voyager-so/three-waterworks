import {
  DoubleSide, Mesh, MeshBasicNodeMaterial, SphereGeometry, Vector4, type Node, type Scene, type StorageBufferAttribute,
} from 'three/webgpu'
import { attribute, float, cameraPosition, positionGeometry, positionWorld, storage, uint, uniform, vec3, wgsl, wgslFn } from 'three/tsl'
import { laboratory } from './tankroom-geometry'

const light=wgsl(`
fn castNoise(p:vec2f)->f32{
  let cell=floor(p);
  let r=fract(p);
  let f=r*r*(3.-2.*r);
  let a=fract(dot(cell,vec2f(.1031,.11369))+vec4f(0.,.1031,.11369,.21679));
  let h=fract(79.81*a*(a+21.91));
  return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
}
// Scattered daylight behind salt-streaked windows. The distant shore
// subtends only a few degrees through the narrow opening.
fn daylight(ray:vec3f,sun:vec3f,grime:f32,t:f32)->vec3f{
  let glow=pow(saturate(dot(sun,ray)),3.);
  let warm=vec3f(1.,.66,.38);
  let az=atan2(ray.x,-ray.z);
  let d=vec2f(az,ray.y);
  let cloud=castNoise(d*vec2f(7.,34.)+.017*t);
  let haze=vec3f(2.15,1.86,1.52)+warm*(1.4*glow+.43*cloud);
  let sky=mix(haze,vec3f(.81,1.52,2.26),smoothstep(.01,.35,ray.y));
  let island=.052*castNoise(vec2f(az*4.1,1.))+.009*castNoise(vec2f(47.*az,7.))
    +.004*castNoise(vec2f(az*151.,3.))-.023;
  let foothills=mix(haze,vec3f(.36,.45,.58),.58+.28*cloud);
  let land=mix(foothills,sky,smoothstep(island-.004,island+.004,ray.y));
  let glitter=castNoise(d*vec2f(54.,296.)+t*.18);
  let sea=vec3f(.71,.92,1.14)+warm*(.43*glitter+glow);
  let exterior=mix(sea,land,smoothstep(-.013,-.007,ray.y));
  return mix(exterior,haze,.18+.21*grime)+warm*glow*2.3;
}
fn sourceAt(p:vec3f)->vec2f{
  return p.yz+(p.x+11.69)*vec2f(.57,-.43)/.7;
}
fn tankSun(p:vec3f)->f32{
  let q=sourceAt(p);
  // The ray traverses 86.84 cm of concrete. The far reveal clips
  // another .5334 m at one side of each slit and .7071 m at the top.
  let slot=abs(fract((q.y-.26672)/4.008+.5)-.5)*4.008;
  let edge=min(min(q.x-2.65,12.7429-q.x),min(slot-.98482,q.y+14.22));
  let width=.016+.003*max(0.,p.x+11.69);
  return smoothstep(-width,width,edge);
}
// Antiderivative of the repeated window mask. Integrate an air column
// analytically, without screen-space history or volumetric raymarches.
fn shaftIntegral(z:f32)->f32{
  let q=z/4.008;
  return floor(q)*2.03836+clamp(fract(q)*4.008-1.25154,0.,2.03836);
}
fn dustyAir(p:vec3f,eye:vec3f,c:vec3f)->vec3f{
  let q=sourceAt(p);
  let delta=sourceAt(eye)-q;
  let d=distance(p,eye);
  let a=(vec2f(2.65,12.7429)-q.x)/select(delta.x,.0001,abs(delta.x)<.0001);
  var lo=saturate(min(a.x,a.y));
  var hi=saturate(max(a.x,a.y));
  let limit=(-14.22-q.y)/select(delta.y,.0001,abs(delta.y)<.0001);
  if(delta.y>0.){lo=max(lo,limit);}else{hi=min(hi,limit);}
  let lengthZ=max(.001,abs(delta.y));
  let span=abs(shaftIntegral(q.y+hi*delta.y)-shaftIntegral(q.y+lo*delta.y))/lengthZ;
  let coverage=select(0.,mix(tankSun(p)*max(0.,hi-lo),span,smoothstep(.005,.17,lengthZ)),hi>lo);
  let alignment=pow(saturate(dot(normalize(eye-p),normalize(vec3f(.7,-.57,.43)))),5.);
  let haze=1.-exp(-.004*d);
  return mix(c,vec3f(.34,.42,.49),haze)+vec3f(1.,.55,.26)*coverage*d*(.003+.017*alignment);
}
`)

const interior=wgslFn(`fn tankInterior(p:vec3f,eye:vec3f,color:vec3f,kind:f32,t:f32,sphere:vec4f,caustic:f32,returnLight:f32)->vec3f{
  let v=normalize(eye-p);
  let face=cross(dpdx(p),dpdy(p));
  let n=face*inverseSqrt(max(dot(face,face),1e-24))*sign(dot(v,face));
  let sun=normalize(vec3f(-.70,.57,-.43));
  let reflected=reflect(-v,n);
  // Angular radius of the sun is .27 degrees. Convolve the silhouette
  // with a pixel footprint to keep its thin contact edge stable in motion.
  let center=sphere.xyz-p;
  let along=dot(center,sun);
  let miss=length(center-along*sun);
  let blur=max(.004,.0047*max(0.,along)+.61*fwidth(miss));
  let shade=1.-smoothstep(-blur,blur,miss-sphere.w);
  let visible=select(1.,1.-shade,sphere.w>0. && along>0.);
  let beam=tankSun(p)*visible;
  // Projected solid angle of a sphere above a diffuse receiver. This
  // term remains when the striker is in the shade of a concrete pier.
  let d2=max(.00001,dot(center,center));
  let facing=saturate(dot(n,center)*inverseSqrt(d2));
  let blocked=facing*saturate(sphere.w*sphere.w/d2);
  let indirect=1.-.93*blocked;

  let rim=pow(1.-saturate(dot(v,n)),4.);
  let q=p.xz+p.y*vec2f(.661,.947);
  let uv=p.xy+p.z*vec2f(.89,.041);
  let span=length(fwidth(p));
  let cloud=castNoise(q*.72);
  let bloom=castNoise(q*3.91+.46*cloud);
  let pores=castNoise(q*19.4+.83*bloom);
  let grain=mix(castNoise(uv*75.),.5,smoothstep(.006,.04,span));
  let streak=castNoise(uv*vec2f(7.6,.74)+cloud*.39);
  let texture=.25*cloud+.36*bloom+.23*pores+.16*grain;
  let beamRGB=vec3f(5.06,3.42,1.94)*beam;
  let sky=vec3f(.19,.31,.41)*saturate(.56+.44*n.y);
  let near=1.-smoothstep(.03,1.98,max(abs(p.x)-3.,abs(p.z)-2.));
  let causticWall=max(.0,returnLight-.76)*(1.-abs(n.y));
  let bounce=vec3f(.03,.16,.184)*near*(1.-smoothstep(.6,2.4,p.y))*(1.+2.8*causticWall);
  let reflectedDye=vec3f(.092,.013,.004)*blocked*(1.-blocked);
  let lit=(sky*mix(1.,caustic,.34)+vec3f(.076,.054,.043)+bounce)*indirect+reflectedDye+beamRGB*saturate(dot(n,sun))*caustic;
  let window=smoothstep(.18,.87,dot(reflected,sun));
  let sheen=beamRGB*pow(saturate(dot(reflected,sun)),111.)+vec3f(1.,.56,.24)*window*window*beam;
  var albedo=color;
  var gloss=.021;
  if(kind<.5){
    // Vertical formwork, recessed panel joints and dark ties.
    let panel=vec2f(select(p.x,p.z,abs(n.x)>.5),select(p.y,p.z,n.y>.65));
    let grid=abs(fract(panel/vec2f(2.004,1.25))-.5);
    let line=smoothstep(.489,.498,max(grid.x,grid.y));
    let bolt=length((grid-.368)*vec2f(2.,1.25));
    let hole=1.-smoothstep(.016,.026+span*.34,bolt);
    let oxide=smoothstep(.43,.77,streak*.7+texture*.3);
    albedo=mix(color,vec3f(.105,.075,.051),.64*oxide);
    albedo*=max(.12,.26+1.19*texture-.31*line-.48*hole);
    albedo*=.36+.64*smoothstep(-.81,.48,p.y);
    let wet=smoothstep(.45,.64,texture+.12*near);
    if(p.y < -.73){
      albedo*=.39*(1.-near);
      gloss=.08+.29*wet;
    }
  }else if(kind<1.5){
    let patina=smoothstep(.5,.78,.56*bloom+.44*pores);
    albedo=mix(color,vec3f(.045,.22,.17),patina*.86)*(.25+1.16*texture);
    gloss=.49-.34*patina;
  }else if(kind<2.5){
    let border=min(3.-abs(p.x),2.-abs(p.z));
    let damp=1.-smoothstep(.12,.39,abs(border-.24)+.19*(texture-.5));
    let scuff=smoothstep(.56,.79,.58*grain+.42*pores);
    albedo*= (.78+.41*texture-.28*scuff-.31*damp)*(.55+.45*smoothstep(0.,.42,border));
    gloss=.13+.36*damp;
  }else if(kind>5.5){
    // Matte measuring lacquer stays readable against backlit steel.
    return dustyAir(p,eye,color*(vec3f(.72,.76,.81)+.25*lit));
  }else if(kind<4.5){return daylight(-v,sun,streak,t);}
  else{return vec3f(7.,2.8,.72);}
  let wetLine=.054*(1.-smoothstep(.01,.065,abs(p.y+.067+.036*streak)));
  let ambient=vec3f(.14,.28,.34)*(.53+.42*reflected.y);
  let shimmer=.94+.06*sin(q.x*6.+t*.62+2.*cloud);
  return dustyAir(p,eye,albedo*lit+gloss*(ambient*(rim+.33)*indirect+sheen)*shimmer+wetLine);
}`,[light])

const ball=wgslFn(`fn tankBall(p:vec3f,q:vec3f,eye:vec3f,flux:f32)->vec3f{
  let n=normalize(q);
  let v=normalize(eye-p);
  let r=reflect(-v,n);
  let sun=normalize(vec3f(-.7,.57,-.43));
  let direct=tankSun(p);
  let key=vec3f(3.62,2.41,1.24)*(.39+.61*direct);
  let aa=max(.002,fwidth(n.y)*.68);
  let band=abs(n.y);
  let seam=1.-smoothstep(.142-aa,.142+aa,band);
  let mark=1.-smoothstep(.088-aa,.088+aa,band);
  var dye=mix(vec3f(1.,.087,.009),vec3f(.017,.026,.047),seam);
  dye=mix(dye,vec3f(1.,.89,.68),mark);
  let pin=smoothstep(.167-aa,.167+aa,band)-smoothstep(.191-aa,.191+aa,band);
  dye=mix(dye,vec3f(.91,.55,.19),pin);
  let ambient=vec3f(.33,.29,.27)*(.79+.36*n.y)+vec3f(.02,.19,.26)*saturate(-n.y);
  let edge=pow(1.-saturate(dot(n,v)),4.);
  let spread=1.+49.*dot(fwidth(r),fwidth(r));
  let clearcoat=key*2.4*pow(saturate(dot(r,sun)),133./spread)/spread;
  let sky=mix(vec3f(.057,.136,.16),vec3f(.36,.43,.57),smoothstep(-.12,.37,r.y));
  // Integrate the image of the slots over a reflected pixel cone.
  // Hard point samples alias into stripes where the sphere curves away.
  let path=(p.x+11.69)/max(.12,-r.x);
  let hit=p.yz+r.yz*path;
  let spreadYZ=.022*path+.62*fwidth(hit);
  let strips=(shaftIntegral(hit.y+spreadYZ.y)-shaftIntegral(hit.y-spreadYZ.y))/(2.*spreadYZ.y);
  let height=smoothstep(2.65-spreadYZ.x,2.65+spreadYZ.x,hit.x)
    *(1.-smoothstep(13.45-spreadYZ.x,13.45+spreadYZ.x,hit.x));
  let slats=strips*height*smoothstep(.21,.55,-r.x);
  let pane=p.y+r.y*(p.z+14.23)/max(.13,-r.z);
  let w=.28+.61*fwidth(pane);
  let port=smoothstep(1.2-w,1.2+w,pane)*(1.-smoothstep(3.55-w,3.55+w,pane))*smoothstep(.21,.51,-r.z);
  let reflection=sky+vec3f(4.91,3.36,1.93)*slats+vec3f(.69,.91,1.14)*port;
  return dustyAir(p,eye,dye*(ambient+key*saturate(dot(n,sun)))*mix(1.,flux,1.-smoothstep(.78,1.62,p.y))+clearcoat+reflection*(.12+.67*edge));
}`,[light])

export function createTankroom(scene:Scene,sample?:(p:Node<'vec3'>)=>Node<'float'>,body?:StorageBufferAttribute){
  const t=uniform(0),sphere=uniform(new Vector4())
  const pose=body?storage(body,'vec4').toReadOnly().element(uint(0)):undefined
  const walls=new MeshBasicNodeMaterial({side:DoubleSide})
  // Fold the footprint up the wall at the gauge and frame. The same
  // moving concentration of light is visible on both sides of the seam.
  const p=positionWorld
  const wallUV=vec3(p.x.mul(p.y.mul(-.19).add(1)),0,p.z.mul(p.y.mul(-.26).add(1)))
  walls.colorNode=interior({p:positionWorld,eye:cameraPosition,color:attribute('color','vec3'),
    kind:attribute('finish','float'),t,sphere:pose??sphere,caustic:sample?.(p)??float(1),
    returnLight:sample?.(wallUV)??float(1)}) as Node<'vec3'>
  const lab=new Mesh(laboratory(),walls)
  lab.name='Tidal laboratory'
  const enamel=new MeshBasicNodeMaterial()
  // Reproject the measured floor irradiance along the underwater sun ray.
  const footprint=vec3(p.x.add(p.y.mul(.66)),0,p.z.add(p.y.mul(.41)))
  enamel.colorNode=ball({p,q:positionGeometry,eye:cameraPosition,flux:sample?.(footprint)??float(1)}) as Node<'vec3'>
  const striker=new Mesh(new SphereGeometry(1,64,40),enamel)
  if(pose){
    enamel.positionNode=positionGeometry.mul(pose.w).add(pose.xyz)
    striker.frustumCulled=false
  }
  striker.name='Impact sphere'
  let disposed=false
  function update(time:number,impactor?:{x:number,y:number,z:number,radius:number}){
    if(disposed)throw Error('Tankroom disposed')
    t.value=time
    if(pose)return
    if(!impactor)throw Error('Expected an impactor pose')
    const {x,y,z,radius}=impactor
    sphere.value.set(x,y,z,Math.max(0,radius))
    striker.visible=radius>0
    striker.position.set(x,y,z)
    striker.scale.setScalar(Math.max(0,radius))
    striker.updateMatrixWorld()
  }
  update(0,{x:1.55,y:3.17,z:0,radius:.62})
  scene.add(lab,striker)
  return {
    striker,update,
    dispose(){
      if(disposed)return
      disposed=true
      lab.removeFromParent()
      striker.removeFromParent()
      lab.geometry.dispose()
      striker.geometry.dispose()
      walls.dispose()
      enamel.dispose()
    }
  }
}
