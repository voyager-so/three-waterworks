export {flumePlan,flumeLayouts,flumeSun,type FlumeLayout,type FlumePlan} from './flume-plan'
import {Color,DoubleSide,Mesh,MeshBasicNodeMaterial,PlaneGeometry,type BufferGeometry,type Node,type Scene} from 'three/webgpu'
import {attribute,cameraPosition,float,normalWorld,positionWorld,uniform,wgsl,wgslFn} from 'three/tsl'
import {flumeGeometry,specimens} from './flume-geometry'
import {type FlumePlan} from './flume-plan'

const hall=wgsl(`
fn steelGrain(p:vec2f)->f32{
  let i=floor(p);
  let t=fract(p);
  let f=t*t*(3.-2.*t);
  let q=fract(dot(i,vec2f(.1391,.4273))+vec4f(0.,.1391,.4273,.5664));
  let h=fract((q+32.74)*q*76.11);
  return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
}
fn flumeLight()->vec3f{return normalize(vec3f(-.56,.72,-.43));}
fn roofUV(p:vec3f)->vec2f{
  return p.xz-(7.19-p.y)*vec2f(.56,.43)/.72+vec2f(.82,-.15);
}
fn roofSun(p:vec3f)->f32{
  let q=abs(fract(roofUV(p)/vec2f(1.76,2.67)+.5)-.5)*vec2f(1.76,2.67);
  let edge=min(q.x-.28,q.y-.082);
  let width=.018+.008*abs(7.19-p.y);
  return smoothstep(-width,width,edge);
}
// Primitive of the main window aperture. Integrate the segment from
// the observer to each visible surface, including the grazing limit.
fn roofPrimitive(x:f32)->f32{
  return floor(x/1.76)*1.20+clamp(fract(x/1.76)*1.76-.28,0.,1.20);
}
fn labAir(p:vec3f,eye:vec3f,col:vec3f)->vec3f{
  let a=roofUV(eye).x;
  let b=roofUV(p).x;
  let dx=abs(a-b);
  let rays=abs(roofPrimitive(a)-roofPrimitive(b))/max(.001,dx);
  let coverage=mix(roofSun(p),rays,smoothstep(.022,.11,dx));
  let range=length(eye-p);
  let phase=pow(saturate(dot(normalize(p-eye),flumeLight())),4.);
  let ambient=mix(col,vec3f(.22,.31,.4),1.-exp(-.009*range));
  return ambient+coverage*range*vec3f(1.,.79,.47)*(.0021+.036*phase);
}
fn labGlints(n:vec3f,v:vec3f)->vec3f{
  let r=reflect(-v,n);
  let sun=pow(saturate(dot(r,flumeLight())),138.);
  let fresnel=.044+.71*pow(1.-saturate(dot(v,n)),4.);
  let slats=smoothstep(.05,.32,r.y)*(.16+.84*smoothstep(.15,.27,abs(fract(3.*r.x+.7*r.z)-.5)));
  return vec3f(1.,.67,.38)*sun*4.2+vec3f(.73,.87,1.)*slats*fresnel;
}
`)
const room=wgslFn(`fn testHall(p:vec3f,eye:vec3f,tint:vec3f,kind:f32)->vec3f{
  let v=normalize(eye-p);
  let face=normalize(cross(dpdx(p),dpdy(p)));
  let n=face*sign(dot(face,v));
  let sun=roofSun(p);
  let q=p.xz+p.y*vec2f(.31,.68);
  let grain=steelGrain(q*23.);
  let stain=steelGrain(q*1.67);
  let seam=abs(fract(vec2f(p.x+p.z,p.y+p.z*.5)*vec2f(.67,.91))-.5);
  let rough=.51+.31*grain+.29*stain-.19*step(.49,max(seam.x,seam.y));
  let ao=.52+.48*smoothstep(-1.2,.28,p.y);
  let radiance=vec3f(.25,.37,.55)*(.68+.32*n.y)
    +vec3f(2.7,1.99,1.18)*sun*max(0.,dot(n,flumeLight()));
  var c=tint*radiance*ao;
  if(kind<.5){
    c*=rough;
  }else if(kind<1.5){
    c=c*(.79+.23*grain)+labGlints(n,v)*(.24+.76*sun);
  }else if(kind>3.5){
    c=tint*.45+labGlints(n,v)*1.62;
  }else if(kind>2.5){
    c=tint*select(1.84,5.2,p.y>6.9);
  }
  return labAir(p,eye,c)*mix(1.,.34,smoothstep(2.4,5.,-p.z));
}`,[hall])

// Sweep the exact obstacle silhouettes onto the measuring bed along
// the key ray. Capsule shadow is a projected segment plus the radius.
const projected=wgsl(`
fn silhouetteRound(p:vec3f,a:vec3f,b:vec3f,r:f32)->f32{
  let s=flumeLight();
  let x=a-p-s*dot(s,a-p);
  let d=b-a-s*dot(s,b-a);
  let t=saturate(-dot(x,d)/max(.000001,dot(d,d)));
  let centre=mix(a,b,t);
  let width=.009+.028*max(.01,centre.y);
  let edge=length(x+t*d)-r;
  let shade=smoothstep(-width,width,edge);
  let near=length(p-centre)-r;
  return mix(1.,shade,smoothstep(-.06,.04,dot(centre-p,s)))*(.55+.45*smoothstep(0.,.26,near));
}
fn silhouetteBlock(p:vec3f,lo:vec3f,hi:vec3f)->f32{
  let a=(lo-p)/flumeLight();
  let b=(hi-p)/flumeLight();
  let q=min(a,b);
  let u=max(a,b);
  let begin=max(0.,max(max(q.x,q.y),q.z));
  let end=min(min(u.x,u.y),u.z);
  let blur=.017+.021*begin;
  let near=length(max(max(lo-p,p-hi),vec3f(0.)));
  return smoothstep(-blur,blur,begin-end)*(.37+.63*smoothstep(0.,.28,near));
}`)

function receiver(plan:FlumePlan){
  const point=(p:readonly number[])=>'vec3f('+p.map(v=>v.toFixed(5)).join(',')+')'
  const attenuation=plan.solids.map(obstacle=>{
    if(obstacle.type==='box')return 'silhouetteBlock(p,'+point(obstacle.min)+','+point(obstacle.max)+')'
    const [a,b]=obstacle.type==='capsule'?[obstacle.a,obstacle.b]:[obstacle.center,obstacle.center]
    return 'silhouetteRound(p,'+point(a)+','+point(b)+','+obstacle.radius.toFixed(5)+')'
  }).join('*')
  return wgslFn(`fn flumeRuler(p:vec3f,eye:vec3f,photons:f32)->vec3f{
    let shade=${attenuation};
    let q=p.xz;
    let edge=vec2f(4.,1.7)-abs(q);
    let stripe=min(edge.x,edge.y);
    let pixel=clamp(length(fwidth(q)),.002,.044);
    let halfGrid=abs(fract(q*2.+.5)-.5)*.5;
    let subGrid=abs(fract(q*10.+.5)-.5)*.1;
    let centimetres=abs(fract(q*20.+.5)-.5)*.05;
    let minor=(1.-smoothstep(.001,.002+pixel,min(subGrid.x,subGrid.y)))*(1.-smoothstep(.008,.022,pixel));
    let engraved=1.-smoothstep(.002,.005+pixel,min(halfGrid.x,halfGrid.y));
    let enamel=mix(vec3f(.396,.552,.534),vec3f(.82,.83,.67),.57+.19*sin(q.x*6.283)*sin(q.y*6.283));
    var albedo=mix(enamel,vec3f(.041,.084,.114),max(.21*minor,.79*engraved));
    if(stripe<.184){
      let across=select(centimetres.x,centimetres.y,edge.x<edge.y);
      let every=select(subGrid.x,subGrid.y,edge.x<edge.y);
      let thick=select(halfGrid.x,halfGrid.y,edge.x<edge.y);
      let tick=select(.045,.092,every<.011)+select(0.,.068,thick<.011);
      let ink=1.-smoothstep(.002,.004+pixel*.47,across);
      albedo=mix(vec3f(.013,.047,.087),vec3f(1.,.95,.77),ink*step(stripe,tick));
    }
    if(abs(stripe-.191)<.009||abs(q.y)<.012){albedo=vec3f(.91,.135,.018);}
    let axis=vec2f(fract(q.x*.5+.75)-.5,q.y);
    let arrow=abs(abs(axis.y)-.105+.95*axis.x);
    if(abs(axis.x)<.1&&arrow<.019){albedo=vec3f(.043,.106,.146);}
    let sun=roofSun(p)*shade;
    let diffuse=vec3f(.23,.39,.52)*(.55+.45*shade)+vec3f(1.95,1.44,.91)*sun*photons;
    return labAir(p,eye,albedo*diffuse);
  }`,[hall,projected])
}

const body=wgslFn(`fn specimen(p:vec3f,eye:vec3f,normal:vec3f,tint:vec3f,bar:f32)->vec3f{
  let n=normalize(normal);
  let v=normalize(eye-p);
  let axis=mix(p.y,p.z+.97,bar);
  let ring=abs(fract(axis*2.+.5)-.5)*.5;
  let notch=abs(fract(axis*10.+.5)-.5)*.1;
  let pixel=clamp(fwidth(axis),.001,.023);
  let belt=1.-smoothstep(.026,.028+pixel,ring);
  let line=1.-smoothstep(.008,.01+pixel,ring);
  let mark=(1.-smoothstep(.001,.004+pixel,notch))*smoothstep(.72,.82,abs(n.z));
  let warning=smoothstep(.46,.54,fract((p.x+p.z)*4.8+p.y*3.9));
  let label=mix(vec3f(.028,.055,.087),vec3f(1.,.91,.69),warning);
  let coating=mix(tint,label,belt);
  let pigment=mix(coating,vec3f(.98,.97,.85),max(.64*mark,line)*smoothstep(.11,.29,1.-abs(n.y)));
  let sun=roofSun(p);
  let rough=.92+.15*steelGrain(p.xz*19.+p.y*13.);
  let diffuse=vec3f(.43,.56,.73)*(.7+.3*n.y)+vec3f(2.85,2.09,1.35)*sun*max(0.,dot(n,flumeLight()));
  let gloss=labGlints(n,v)*(.27+.73*sun);
  let c=pigment*rough*diffuse*(.51+.49*smoothstep(0.,.32,p.y))+gloss;
  return labAir(p,eye,c);
}`,[hall])

// Cut away only the near architectural layer when orbiting behind the
// experiment. Leave the tank itself intact, including gauges opposite
// the observer. All preset views clear the near walls.
const cutaway=wgslFn(`fn flumeSection(p:vec3f,eye:vec3f)->f32{
  let overhead=eye.y>4.35&&p.y>4.33;
  let rear=eye.z< -3.65&&p.z< -4.19;
  let staff=eye.z< -2.06&&p.z< -1.71&&p.z> -2.14&&p.y>.45;
  let front=eye.z>8.62&&p.z>8.94;
  let endWall=abs(eye.x)>13.1&&p.x*sign(eye.x)>13.38;
  return select(1.,0.,overhead||rear||staff||front||endWall);
}`)

export function createFlumeLab(scene:Scene,plan:FlumePlan,sample?:(p:Node<'vec3'>)=>Node<'float'>){
  const p=positionWorld,eye=cameraPosition
  const meshes:Mesh<BufferGeometry,MeshBasicNodeMaterial>[]=[]
  function add(name:string,geometry:BufferGeometry,shade:Node<'vec3'>){
    const material=new MeshBasicNodeMaterial({side:DoubleSide})
    material.colorNode=shade
    const mesh=new Mesh(geometry,material)
    mesh.name=name
    meshes.push(mesh)
    scene.add(mesh)
    return mesh
  }
  const hallMesh=add('Hydraulic laboratory',flumeGeometry(plan),
    room(p,eye,attribute('color','vec3'),attribute('finish','float')) as Node<'vec3'>)
  hallMesh.material.opacityNode=cutaway(p,eye) as Node<'float'>
  hallMesh.material.alphaTest=.01
  const bed=new PlaneGeometry(8.015,3.415).rotateX(-Math.PI/2).translate(0,-.004,0)
  add('Survey bed',bed,receiver(plan)(p,eye,sample?.(p)??float(1)) as Node<'vec3'>)
  specimens(plan).forEach(({g,tint},i)=>{
    const bar=plan.layout==='sill'&&i===0?1:0
    add('Specimen '+(i+1),g,body(p,eye,normalWorld,uniform(new Color(tint)),float(bar)) as Node<'vec3'>)
  })
  let disposed=false
  return {dispose(){
    if(disposed)return
    disposed=true
    for(const mesh of meshes){
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }}
}
