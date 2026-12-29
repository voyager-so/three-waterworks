import {flight} from '../src/spray-cloud'
import type {sprayField} from './spray-field'
import {
  DataTexture,DoubleSide,FloatType,InstancedBufferAttribute,InstancedBufferGeometry,Matrix4,
  Mesh,MeshBasicNodeMaterial,PlaneGeometry,RGBAFormat,Vector3,type Node,type Object3D,type Scene,
} from 'three/webgpu'
import {
  attribute,cameraPosition,cameraWorldMatrix,positionGeometry,positionWorld,texture,uniform,
  uv,varying,vec3,wgsl,wgslFn,
} from 'three/tsl'
import {createLocalSampler} from '../src/spectral/local'
import {foamStructure} from '../src/detail/foam-structure'
import {swellWGSL,type WaterStyle} from '../src/waves'
import type {BoatState,createOcean} from '../src'
import {bowRate,bowRows,createBowHistory} from './bow-history'

type Form='sloop'|'launch'|'sprint'

// Local +Z is forward. Narrow displacement bows carry water nearly to
// the stem, planing hulls leave their forward overhang clear.
const stem=wgsl(`
fn stemWidth(row:f32,sloop:f32)->vec2f{
  let aft=row*mix(2.65,3.35,sloop);
  let z=mix(1.91,3.4,sloop)-aft;
  let beam=mix(.19+aft*(.415-.085*aft),.034+aft*(.439-.051*aft),sloop);
  return vec2f(beam,z);
}
fn stemFlow(u:f32,v:f32,t:f32)->f32{
  let q=u*8.+v*17.-t*8.;
  return .53*sin(q+1.2*sin(v*33.-t*9.))+.29*cos(q*2.3+u*6.)+.18*sin(v*83.-t*19.);
}`)

// At the lip the sheet bends out and down. A second short wavelength
// disturbs the edge before it separates into ballistic spray.
const frame=wgslFn(`fn bowFrame(uv:vec2f,hull:mat4x4f,side:f32,t:f32,sloop:f32)->vec3f{
  let u=uv.x;
  let station=stemWidth(uv.y,sloop);
  let noise=stemFlow(u,uv.y,t);
  let spread=(.25+.57*uv.y)*(.97+.16*noise);
  let offset=spread*(1.-cos(u*1.64))-.054;
  return (hull*vec4f(side*(station.x+offset),0.,station.y-.29*u*u,1.)).xyz;
}`,[stem])

const crest=wgslFn(`fn bowRise(uv:vec2f,p:vec3f,sea:f32,t:f32,drive:f32,sloop:f32)->vec4f{
  let u=uv.x;
  let v=uv.y;
  let entry=smoothstep(-.17,.075,sea-p.y+.15*v);
  let side=smoothstep(.0,.18,v)*(1.-smoothstep(.51,.99,v));
  let energy=side*entry*drive;
  let noise=stemFlow(u,v,t);
  let lip=sin(2.41*u+.21);
  let rise=lip*(.204+.057*noise)*energy;
  let bank=sloop*.165*side*drive*(1.-u);
  return vec4f(p.x,sea+bank+rise+.009,p.z,energy);
}`,[stem])

const surface=wgslFn(`fn bowSkin(p:vec3f,eye:vec3f,q:vec2f,t:f32,amount:f32,light:vec3f,
    cells:texture_2d<f32>,s:sampler)->vec4f{
  let view=normalize(eye-p);
  let g=cross(dpdy(p),dpdx(p));
  let n=g*inverseSqrt(max(1.e-18,dot(g,g)));
  let shine=pow(1.-saturate(abs(dot(n,view))),3.);
  let flow=vec2f(q.x*.47-t*.38,q.y*2.4-t*1.53);
  let pores=textureSample(cells,s,flow*.67);
  let edge=q.x+.19*stemFlow(q.x,q.y,t);
  let film=smoothstep(.31,.9,edge);
  let foam=saturate(amount*smoothstep(.04,.53,film-.61*pores.r-.26*pores.g+.12*pores.a));
  let water=mix(vec3f(.019,.18,.205),light,.13+.77*shine);
  let white=light*(.99+.23*pores.a-.31*pores.b+.21*abs(n.y));
  let fade=smoothstep(.01,.22,q.x)*(1.-smoothstep(.72,1.04,edge));
  return vec4f(mix(water,white,foam),fade*(.36+.6*max(foam,shine)));
}`,[stem])

// Fast planing hulls eject a wide fan from each chine and a much
// narrower central jet astern. The plume turns with its launch history,
// including the yaw velocity of the propeller about the pilot.
const rooster=`
  if(stern){
    let rate=smoothstep(2.1,8.,motion.z)*smoothstep(-.44,.01,water-source.y);
    let pulse=stemFlow(.71,z*.28,t);
    let lift=select(.94+1.84*r.z,1.76+1.98*r.z,core)*rate*(1.+.23*pulse);
    let spread=select(1.91+2.16*r.z+.87*jitter,.19+1.36*r.y,core);
    let aft=select(.19-.28*jitter,-.09-.28*jitter,core);
    let velocity=motion.xy*aft+port.xz*(r.x*spread*rate+z*motion.w*.36);
    let fade=smoothstep(.0,.021,age)*(1.-smoothstep(.38,.91,age));
    return sprayFlight(vec3f(source.x,water+.058,source.z),vec3f(velocity.x,lift,velocity.y),age,
      drag,wind,radius,rate*fade*mass);
  }`

// Interpolate launch transforms at the time of separation. Airborne
// spray inherits only part of the hull velocity and falls in world Y.
function dropsFor(style:WaterStyle,scale:number,sprint:boolean){
  return wgslFn(`fn stemDrop(r:vec4f,clock:f32,tab:texture_2d<f32>,sloop:f32${sprint?')->mat3x3f':',cam:mat4x4f,quad:vec3f)->vec4f'}{
  let stern=${sprint?'r.w>.28':'false'};
  let life=select(.49+.23*r.z,.97+.175*r.y,stern);
  let age=fract(clock/life+${sprint?'fract(41.*r.w)':'r.w'})*life;
  let row=age*${bowRate}.;
  let j=i32(row);
  let a=fract(row);
  let center=mix(textureLoad(tab,vec2i(0,j),0),textureLoad(tab,vec2i(0,j+1),0),a);
  let port=mix(textureLoad(tab,vec2i(1,j),0),textureLoad(tab,vec2i(1,j+1),0),a);
  let front=mix(textureLoad(tab,vec2i(2,j),0),textureLoad(tab,vec2i(2,j+1),0),a);
  let motion=mix(textureLoad(tab,vec2i(3,j),0),textureLoad(tab,vec2i(3,j+1),0),a);
  let k=.097+.55*r.y*r.y;
  let station=stemWidth(k,sloop);
  let src=center.xyz+port.xyz*r.x*(station.x+.11+.21*k)+front.xyz*station.y;
  ${sprint?`let core=r.w>.57;
  let across=select(.71,.14*r.y,core);
  let z=select(-1.94+2.53*r.y,-2.36,core);
  let source=center.xyz+port.xyz*(r.x*across)+front.xyz*z;
  let p=select(src.xz,source.xz,stern);`:'let p=src.xz;'}
  let t=clock-age;
  var swell=vec3f(0.);
  ${swellWGSL(style)}
  let water=swell.x*${scale.toFixed(2)};
  ${sprint?`// Raked runner from the transom pad to the lifted stem.
  let keel=-.19+.073*max(0.,station.y-.19)+.184*max(0.,station.y-.81);
  let entry=smoothstep(-.028,.082,water-src.y-keel);`:'let entry=smoothstep(-.19,.05,water-src.y+.15*k);'}
  let drive=smoothstep(.4,mix(5.,2.9,sloop),motion.z)*entry;
  let lateral=r.x*vec2f(port.w,-center.w);
  let jitter=fract(736.4*r.z);
  ${sprint?`let family=fract(613.*r.y);
  let mist=family<.079;
  let radius=select(select(.002+.006*jitter*jitter,.006+.013*jitter,family>.75),.063+.121*age,mist);
  let mass=select(select(.87,.28,family>.75),.012,mist);
  let drag=select(.56,3.7,mist);
  let wind=vec3f(-1.7,0.,.45);`:'let side=cam[0].xyz*quad.x+cam[1].xyz*quad.y;'}
  ${sprint?rooster:''}
  let impact=stemFlow(.68,k,t);
  let lift=(.54+1.41*r.z*r.z+.52*impact)*drive;
  let speed=motion.xy*(.21+.52*jitter)+lateral*(.56+1.65*r.z)*drive;
  ${sprint?`let fade=smoothstep(.0,.018,age)*(1.-smoothstep(.29,.49,age));
  return sprayFlight(vec3f(src.x,water+(.083+.067*impact)*drive,src.z),
    vec3f(speed.x,lift,speed.y),age,drag,wind,radius,fade*drive*mass);`:`let rise=(.14+.092*sloop+.09*impact)*drive+age*(lift-4.905*age);
  let velocity=vec3f(speed.x,lift-9.81*age,speed.y);
  let width=.003+.013*jitter*jitter;
  let billboard=side*width+.009*velocity*dot(side,velocity)/max(1.,dot(velocity,velocity));
  let pos=src+vec3f(speed.x*age,water-src.y+rise,speed.y*age)+billboard;
  let fade=smoothstep(.0,.052,age)*smoothstep(.0,.135,rise)*(1.-smoothstep(.41,.49,age));
  return vec4f(pos,fade*drive);`}
}`,[stem,flight])
}

export function bowSheet(scene:Scene,ocean:ReturnType<typeof createOcean>,root:Object3D,form:Form,style:WaterStyle,seedOffset=0,field?:ReturnType<typeof sprayField>){
  const sloop=Number(form==='sloop')
  const strength=uniform(0),time=uniform(0),hull=uniform(new Matrix4())
  const scale=sloop?1.21:form==='sprint'?.64:1
  const history=createBowHistory()
  const poses=new DataTexture(history.data,4,bowRows,RGBAFormat,FloatType)
  const count=field?(field.high?49152:16384):sloop?7168:3584
  let seed=19471+seedOffset
  const random=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const seeds=new InstancedBufferAttribute(new Float32Array(count*4),4)
  for(let i=0;i<count;i++)seeds.setXYZW(i,i%2?1:-1,random(),random(),random())
  const forward=new Vector3()
  function record(t:number,pose:BoatState){
    root.updateWorldMatrix(true,false)
    forward.setFromMatrixColumn(root.matrixWorld,2)
    const heading=Math.atan2(forward.x,forward.z)
    return history.update(t,root.matrixWorld,{...pose,heading,impact:0})
  }
  if(field){
    const particle=dropsFor(style,scale,true)(attribute('spraySeed','vec4'),time,texture(poses),sloop) as Node<'mat3'>
    const pivot=uniform(new Vector3())
    const source=field.add(count,particle,pivot)
    source.geometry.setAttribute('spraySeed',seeds)
    source.visible=false
    return {
      record,
      update(t:number,pose:BoatState|undefined,wake:boolean,spray:boolean){
        source.visible=false
        if(pose&&wake){
          const track=record(t,pose)
          pivot.value.setFromMatrixPosition(root.matrixWorld)
          time.value=t
          poses.needsUpdate=true
          source.visible=spray&&track.speed>.15
        }
        field.update()
      },
      dispose(){poses.dispose()},
    }
  }
  const sample=createLocalSampler(ocean.simulation)
  const swell=wgslFn(`fn bowSwell(p:vec2f,t:f32)->f32{
    var swell=vec3f(0.);
    ${swellWGSL(style)}
    return swell.x*${scale.toFixed(2)};
  }`)
  const cells=texture(foamStructure())
  const light=style==='storm'?vec3(.41,.55,.62):style==='sunset'?vec3(1.16,.79,.59):vec3(.91,1.07,1.19)
  const sheet=new PlaneGeometry(1,1,16,100)
  const sides=[-1,1].map(side=>{
    const at=frame(uv(),hull,side,time,sloop) as Node<'vec3'>
    const water=sample(at.xz).x.add(swell(at.xz,time) as Node<'float'>)
    const hit=crest(uv(),at,water,time,strength,sloop) as Node<'vec4'>
    const mat=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide})
    mat.forceSinglePass=true
    mat.positionNode=hit.xyz
    const skin=surface(positionWorld,cameraPosition,uv(),time,ocean.foam,light,cells,cells) as Node<'vec4'>
    mat.colorNode=skin.rgb
    mat.opacityNode=skin.w.mul(varying(hit.w))
    return new Mesh(sheet,mat)
  })
  const plane=new PlaneGeometry()
  const g=new InstancedBufferGeometry()
  g.setIndex(plane.index)
  g.setAttribute('position',plane.attributes.position)
  g.setAttribute('uv',plane.attributes.uv)
  g.setAttribute('spraySeed',seeds)
  g.instanceCount=count
  const jet=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const arc=dropsFor(style,scale,false)(attribute('spraySeed','vec4'),time,texture(poses),sloop,cameraWorldMatrix,positionGeometry) as Node<'vec4'>
  jet.positionNode=arc.xyz
  jet.colorNode=light.mul(1.14)
  jet.opacityNode=uv().sub(.5).length().smoothstep(.04,.5).oneMinus().mul(varying(arc.w))
  const drops=new Mesh(g,jet)
  const parts=[...sides,drops]
  for(const mesh of parts){
    mesh.frustumCulled=false
    mesh.renderOrder=mesh===drops?5:3
    mesh.visible=false
    scene.add(mesh)
  }
  return {
    record,
    update(t:number,pose:BoatState|undefined,wake:boolean,spray:boolean){
      for(const mesh of parts)mesh.visible=false
      if(!pose||!wake)return
      const {speed}=record(t,pose)
      time.value=t
      strength.value=Math.min(1,speed/(sloop?2.8:5))
      hull.value.copy(root.matrixWorld)
      poses.needsUpdate=true
      for(const mesh of parts)mesh.visible=speed>.15&&(mesh!==drops||spray)
    },
    dispose(){
      for(const mesh of parts){mesh.removeFromParent();mesh.material.dispose()}
      cells.value.dispose();poses.dispose();sheet.dispose();plane.dispose();g.dispose()
    },
  }
}
