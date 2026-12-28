import { DoubleSide, Mesh, MeshBasicNodeMaterial, Vector3, type Node, type Scene } from 'three/webgpu'
import { attribute, cameraPosition, positionWorld, uniform, wgsl, wgslFn } from 'three/tsl'
import { lighthouseLamp, lighthouseShell, revolvingOptic } from './lighthouse-model'
export { lighthouseLamp } from './lighthouse-model'

/** +Z at zero, toward +X. One revolution every nine seconds. */
export const lighthouseHeading=(timeSeconds:number)=>timeSeconds*(2*Math.PI/9)

const grain=wgsl(`
fn beaconHash(p:vec2f)->f32{
  var q=fract(p.xyx*vec3f(.1273,.1337,.103));
  q+=dot(q,q.yzx+29.71);
  return fract((q.x+q.y)*q.z);
}
fn beaconNoise(p:vec2f)->f32{
  let i=floor(p);
  let q=fract(p);
  let f=q*q*(3.-2.*q);
  return mix(mix(beaconHash(i),beaconHash(i+vec2f(1.,0.)),f.x),
    mix(beaconHash(i+vec2f(0.,1.)),beaconHash(i+1.),f.x),f.y)-.5;
}`)

const coating=wgslFn(`fn graniteTower(p:vec3f,c:vec3f,eye:vec3f,id:f32,
    center:vec3f,heading:vec3f,sun:vec3f)->vec3f{
  let delta=p-center;
  let v=normalize(eye-p);
  let face=cross(dpdx(p),dpdy(p));
  let normal=face*inverseSqrt(max(dot(face,face),1e-24))*sign(dot(v,face));
  let radial=delta.xz/max(.001,length(delta.xz));
  let pixel=length(fwidth(p));
  let angle=atan2(delta.x,delta.z+.00001);
  let u=angle/6.283185+.5;
  let uv=vec2f(u*11.,p.y);
  let mottled=beaconNoise(uv*3.37);
  let salt=beaconNoise(uv*17.3+.91*mottled);
  let grit=beaconNoise(uv*65.+salt)* (1.-smoothstep(.006,.031,pixel));
  let rain=beaconNoise(uv*vec2f(14.1,.97)+.15*mottled);
  let lampDir=vec3f(heading.x,0.,heading.z);
  let glow=max(0.,dot(v,lampDir));
  let kind=i32(round(id));
  if(kind==4){
    let lensDot=max(0.,dot(radial,heading.xz));
    let pane=pow(lensDot,8.);
    let stepPhase=abs(fract(delta.y/.084)-.5);
    let ring=mix(1.-smoothstep(.33,.48,stepPhase),.74,smoothstep(.018,.096,pixel));
    let focused=pow(glow,103.)*pow(lensDot,3.);
    let flux=(.73+2.8*pane+22.*focused)*(.41+.85*ring);
    return flux*c+vec3f(1.,.86,.51)*focused*6.;
  }
  var base=c;
  var n=normal;
  if(kind==1){
    let uvBlock=vec2f(16.*u,(p.y-2.97)*3.21);
    let cell=vec2f(uvBlock.x+.5*floor(uvBlock.y),uvBlock.y)+.017*salt;
    let edge=abs(fract(cell)-.5);
    let width=.015+.96*pixel;
    let joint=smoothstep(.471-width,.483+width,max(edge.x,edge.y))*(1.-smoothstep(.058,.24,pixel));
    let chip=smoothstep(.29,.539,.56*mottled+.72*salt+.54*grit);
    let streak=smoothstep(.035,.36,rain+.21*salt)*smoothstep(.055,.78,p.y-2.63);
    let dark=1.-smoothstep(2.38,3.62,p.y+.31*mottled+.37*salt);
    let rust=vec3f(.31,.158,.065)*streak*smoothstep(8.7,12.7,p.y);
    let mineral=.948+.105*beaconHash(floor(cell))+.17*mottled+.22*salt+.32*grit;
    base=mix(c,vec3f(.28,.237,.202),.79*chip)*mineral*(1.-.48*joint-.21*streak)*(1.-.68*dark);
    base=mix(base,rust,.24*streak);
    n=normalize(mix(normal,vec3f(radial.x,normal.y,radial.y),.84));
  }
  if(kind==2){
    base=mix(base,vec3f(.074,.054,.033),smoothstep(-.28,.42,rain+.55*salt));
  }
  let ambient=mix(vec3f(.123,.146,.169),vec3f(.52,.659,.83),.5+.5*n.y);
  let key=vec3f(1.46,1.16,.88)*saturate(dot(n,sun));
  let shade=1.-.41*smoothstep(12.06,13.4,p.y)*(1.-smoothstep(13.42,13.654,p.y));
  let r=reflect(-v,n);
  let flash=pow(max(0.,dot(r,sun)),82.);
  let wet=1.-smoothstep(1.96,4.19,p.y+.46*rain);
  let rim=pow(1.-saturate(dot(v,n)),4.);
  let polish=select(.29,.024+.12*wet,kind==1);
  var body=base*(ambient+key)*shade+polish*(vec3f(.54,.671,.793)*rim+.83*flash);
  if(kind==3){
    body+=vec3f(.071,.098,.137)*smoothstep(.1,.82,r.y);
    body+=vec3f(.26,.097,.022)*(1.-smoothstep(9.,12.,p.y));
  }
  let spill=1.-smoothstep(.65,2.16,length(delta));
  let facing=saturate(dot(n,-delta)/max(.01,length(delta)));
  body+=vec3f(1.,.44,.098)*spill*(.068+.59*facing)*(.59+.93*pow(saturate(dot(radial,heading.xz)),6.));
  return mix(body,vec3f(.257,.363,.42),1.-exp(-.005*max(0.,distance(p,eye)-7.)));
}`,[grain])

export function createLighthouse(scene:Scene){
  const heading=uniform(new Vector3(0,0,1))
  const paint=new MeshBasicNodeMaterial({side:DoubleSide,fog:false})
  paint.colorNode=coating({p:positionWorld,c:attribute('color','vec3'),eye:cameraPosition,
    id:attribute('coating','float'),center:uniform(lighthouseLamp.clone()),heading,
    sun:uniform(new Vector3(-.6,.32,-.73).normalize())}) as Node<'vec3'>
  const body=new Mesh(lighthouseShell(),paint)
  const lamp=new Mesh(revolvingOptic(),paint)
  body.name='Granite lighthouse'
  lamp.name='Fresnel lantern'
  lamp.position.copy(lighthouseLamp)
  scene.add(body,lamp)
  let disposed=false
  return {
    update(timeSeconds:number){
      if(disposed)throw Error('Lighthouse disposed')
      if(!Number.isFinite(timeSeconds))throw RangeError('Invalid beacon clock')
      const phase=lighthouseHeading(timeSeconds)
      lamp.rotation.y=phase
      heading.value.set(Math.sin(phase),0,Math.cos(phase))
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const m of [body,lamp]){m.removeFromParent();m.geometry.dispose()}
      paint.dispose()
    },
  }
}
