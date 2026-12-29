import { DoubleSide, Euler, Mesh, MeshBasicNodeMaterial, Vector3, type Node, type Scene } from 'three/webgpu'
import { attribute, cameraPosition, float, positionWorld, uniform, wgsl, wgslFn } from 'three/tsl'
import { deckGeometry, measuringBed } from './ballast-deck-geometry'

const fixtures=wgsl(`
fn deckPaintNoise(p:vec2f)->f32{
  let a=fract(dot(floor(p),vec2f(.1031,.11369))+vec4f(0.,.1031,.11369,.21679));
  let h=fract(a*(a+29.64)*61.71);
  let q=fract(p);
  let f=q*q*(3.-2.*q);
  return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
}
// Closest point on the overhead strip to the reflected ray. The wide
// term catches diffuse spill, the narrow one models lacquer highlights.
fn deckLight(p:vec3f,n:vec3f,r:vec3f,z:f32,blur:f32)->vec3f{
  let offset=vec3f(clamp(p.x,-3.4,3.4),3.52,z)-p;
  let d=max(.05,length(offset));
  let along=max(0.,dot(offset.yz,r.yz)/max(.01,dot(r.yz,r.yz)));
  let q=p+along*r;
  let miss=length(q-vec3f(clamp(q.x,-3.4,3.4),3.52,z));
  let falloff=1./(1.+.52*d*d);
  let spill=falloff*(.11+.89*saturate(dot(n,offset/d)));
  let line=1.-smoothstep(.016,.036+.029*along+blur,miss);
  let housing=smoothstep(.04,.14,abs(q.x-round(q.x)))*smoothstep(.37,.57,abs(q.x));
  let shine=line*housing*falloff;
  return vec3f(spill,shine,0.);
}
`)

const finish=wgslFn(`fn ballastFinish(p:vec3f,eye:vec3f,c:vec3f,kind:f32,
    sun:vec3f,up:vec3f,motion:vec3f,flux:f32)->vec3f{
  let view=normalize(eye-p);
  let face=cross(dpdx(p),dpdy(p));
  let n=face*inverseSqrt(max(dot(face,face),1e-24))*sign(dot(view,face));
  let r=reflect(-view,n);
  let size=length(fwidth(p));
  let q=p.xz+p.y*vec2f(.86,.236);
  let wear=deckPaintNoise(q*3.15);
  let speck=mix(deckPaintNoise(q*69.+.13*wear),.5,smoothstep(.006,.028,size));
  let polish=.51*wear+.49*speck;
  let uv=p.xy+p.z*vec2f(.34,.69);
  let drip=deckPaintNoise(uv*vec2f(19.,2.61)+.37*wear);
  let wet=smoothstep(.4,.76,polish+.13*drip);
  let edge=pow(1.-saturate(dot(n,view)),4.);
  let d=max(abs(p.x)-4.24,abs(p.z)-1.3);
  let foot=1.-smoothstep(-.24,.62,d);
  var paint=c*(.72+.52*polish);
  var gloss=.084+.1*wet;
  var ao=1.;
  var visibility=1.;
  if(kind>.5 && kind<1.5){
    let steel=abs(fract(p.xz/vec2f(1.68,3.)+.5)-.5);
    let joint=min(steel.x*1.68,steel.y*3.);
    let seam=1.-smoothstep(.003,.015+.3*size,joint);
    let chalk=.13*drip+.25*(polish-.5);
    paint=c*(.66-.24*wet+chalk-.23*seam);
    let scale=deckPaintNoise(uv*34.+.6*speck);
    let rust=smoothstep(.61,.83,drip*.65+.35*scale+.16*seam);
    paint=mix(paint,vec3f(.14,.063,.03)*(.37+.75*speck),rust);
    gloss=.028+.16*wet;
    ao=1.-.81*foot;
    let projected=p.xz+sun.xz*((.49-p.y)/max(.1,sun.y));
    let shadow=max(abs(projected.x)-4.28,abs(projected.y)-1.29);
    visibility=smoothstep(-.11,.13,shadow);
  }else if(kind>1.5 && kind<2.5){
    return vec3f(6.2,3.09,1.29);
  }else if(kind>2.5 && kind<3.5){
    return vec3f(.66,3.1,4.4);
  }else if(kind>3.5 && kind<4.5){
    return c*vec3f(1.19,1.03,.85);
  }else if(kind>4.5 && kind<5.5){
    // Port and starboard instruments show roll and pitch respectively.
    let a=clamp(4.*select(motion.y,motion.z,p.x>0.),-2.19,2.19);
    let dial=vec2f(p.x-sign(p.x)*4.64,p.y-1.66);
    let ray=vec2f(sin(a),cos(a));
    let gap=length(dial-ray*clamp(dot(dial,ray),-.033,.119));
    let needle=1.-smoothstep(.007,.012+.36*size,gap);
    return mix(vec3f(1.26,.93,.57),vec3f(.54,.023,.004),needle);
  }else if(kind>5.5){
    ao=.49+.51*smoothstep(.0,.4,min(4.-abs(p.x),1.1-abs(p.z)));
    gloss=.126;
  }
  let moon=vec3f(1.51,1.39,1.19);
  let warm=vec3f(1.0,.49,.168);
  let cool=vec3f(.156,.287,.487);
  let south=deckLight(p,n,r,1.101,size);
  let north=deckLight(p,n,r,-1.101,size);
  let strips=south+north;
  let pod=vec3f(4.016*sign(p.x),clamp(p.y,.655,3.445),1.19*sign(p.z))-p;
  let proximity=1./(1.+4.8*dot(pod,pod));
  let horizon=dot(r,up);
  let env=mix(vec3f(.093,.132,.16),cool,smoothstep(-.1,.32,horizon))
    +vec3f(.26,.32,.38)*exp(-abs(horizon)*8.);
  let fill=cool*(.51+.34*dot(n,up))+.68*warm*strips.x+vec3f(.23,.71,.84)*proximity;
  let key=moon*saturate(dot(n,sun))*visibility*flux;
  let shine=moon*pow(saturate(dot(r,sun)),94.)*visibility+2.47*warm*strips.y;
  return paint*(fill+key)*ao+(gloss+.49*edge)*(env*ao+shine);
}`,[fixtures])

type Caustics=(p:Node<'vec3'>)=>Node<'float'>

/** The simulation and the camera share ship space. World directions
 * rotate back into that space; the tank itself never moves away from its field. */
export function createBallastDeck(scene:Scene,sample?:Caustics){
  const sun=uniform(new Vector3()),up=uniform(new Vector3()),motion=uniform(new Vector3())
  const rotation=new Euler()
  const worldSun=new Vector3(.24,.9,-.3).normalize()
  function layer(bed:boolean){
    const material=new MeshBasicNodeMaterial({side:DoubleSide})
    const flux=bed&&sample?sample(positionWorld):float(1)
    material.colorNode=finish({p:positionWorld,eye:cameraPosition,c:attribute('color','vec3'),
      kind:bed?float(6):attribute('finish','float'),sun,up,motion,flux}) as Node<'vec3'>
    const mesh=new Mesh(bed?measuringBed():deckGeometry(),material)
    mesh.name=bed?'Ballast measuring bed':'Weather deck'
    return mesh
  }
  const meshes=[layer(false),layer(true)]
  scene.add(...meshes)
  let disposed=false
  function update(t:number,roll:number,pitch:number){
    if(disposed)throw Error('Ballast deck disposed')
    motion.value.set(t,roll,pitch)
    rotation.set(-pitch,0,-roll,'ZYX')
    sun.value.copy(worldSun).applyEuler(rotation)
    up.value.set(0,1,0).applyEuler(rotation)
  }
  update(0,0,0)
  return {
    update,
    dispose(){
      if(disposed)return
      disposed=true
      for(const mesh of meshes){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
