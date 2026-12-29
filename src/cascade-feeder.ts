import { type WebGPURenderer,
  BufferAttribute, DoubleSide, Mesh, MeshBasicNodeMaterial, PlaneGeometry,
  Vector4, type Node, type Scene,
} from 'three/webgpu'
import { attribute, cameraPosition, positionGeometry, positionWorld, float, uniform, varying, vec3, wgslFn } from 'three/tsl'
import { cascadeConfig, type CascadeSettings } from './cascade-config.js'
import { bindLighting, environment } from './lighting.js'
import { bins, hz, launchStream } from './cascade-launch.js'
import { field } from './cascade-field.js'

export interface FeederRock {
  x:number
  z:number
  radius:number
}

// Bake a bow wave, two oblique standing waves, downstream turbulence and
// a lateral deflection field. This cost only occurs when adding the river.
function channel(width:number,height:number,lipZ:number,rocks:readonly FeederRock[]){
  for(const {x,z,radius} of rocks){
    if(![x,z,radius].every(Number.isFinite)||radius<=0)throw new RangeError('Invalid feeder rock')
  }
  const geometry=new PlaneGeometry(width,60,bins-1,400)
    .rotateX(-Math.PI/2).translate(0,height,lipZ-30)
  const positions=geometry.getAttribute('position')
  const data=new BufferAttribute(new Float32Array(positions.count*3),3)
  for(let i=0;i<positions.count;i++){
    const x=positions.getX(i)
    const z=positions.getZ(i)
    let crest=0,foam=0,bend=0
    for(const rock of rocks){
      const dx=(x-rock.x)/rock.radius
      const dz=(z-rock.z)/rock.radius
      if(dz < -4 || dz>18 || Math.abs(dx)>9)continue
      const bow=Math.exp(-5*(Math.hypot(dx,dz)-1.08)**2)
      const wake=Math.max(0,Math.min(1,dz+1))*Math.exp(-.22*Math.abs(dz))
      const fork=Math.exp(-4*(Math.abs(dx)-.84-.38*dz)**2)*wake
      const trail=wake*Math.exp(-dx*dx/(1.4+.42*dz*dz))
      crest+=rock.radius*(.41*bow+.33*fork+.15*trail*Math.sin(3*dz))
      foam+=.93*bow+.9*fork+trail
      bend+=rock.radius*dx*Math.exp(-.48*dx*dx-.08*dz*dz)
    }
    data.setXYZ(i,crest,foam,bend)
  }
  geometry.setAttribute('riverWake',data)
  return geometry
}

const chute=wgslFn(`fn chute(p:vec3f,wake:vec3f,cfg:vec4f,time:f32,flow:f32,lip:vec4f,v:vec4f)->vec3f{
  let z=p.z-cfg.y;
  let age=max(-.43,z/max(.2,cfg.w));
  let upstream=smoothstep(.0,1.15,-z);
  let lane=p.x-wake.z;
  let swell=dropNoise(vec2f(lane*1.46,(z-time*cfg.w)*1.8))-.5;
  let ripples=sin(8.*z-5.*lane+2.4*time)*sin(3.4*lane+4.3*time);
  let head=flow*(.17+.08*swell+.035*ripples)+wake.x+flow*wake.y*swell*.24;
  let tangent=vec3f(age*v.x,lip.x+age*v.y,age*(v.z-cfg.w));
  return p+mix(tangent,vec3f(0.,head,0.),upstream);
}`,[field])

const inputs='p:vec3f,wake:vec3f,eye:vec3f,cfg:vec4f,time:f32,flow:f32'
const surface=`
  let z=p.z-cfg.y;
  let lane=p.x-.84*wake.z;
  let current=vec2f(lane,z-time*cfg.w);
  let lip=smoothstep(-1.8,0.,z);
  let bank=smoothstep(.38,.5,abs(p.x/cfg.z));
  let white=wake.y+.5*bank+.37*lip;
  let v=dropNoise(current*vec2f(1.7,1.1));
  let shear=dropNoise(current*vec2f(5.2,2.1));
  let uv=current+vec2f(.24*v,.12*shear)+vec2f(.024,.08)*sin(3.3*current.yx);
  let r=dropNoise(uv*vec2f(9.,5.));
  let sparkle=dropNoise(uv*vec2f(26.,11.));
  let detail=mix(dropNoise(uv*vec2f(63.,42.)),.5,smoothstep(.01,.1,length(fwidth(uv))));
  let foam=smoothstep(.609,.904,.25*r+.24*sparkle+.23*detail+.14*shear+.14*v+
    (.025+.47*min(1.1,white))*(.6+.4*flow));
  let N=normalize(cross(dpdx(p),dpdy(p)));
  let n=normalize(N*sign(N.y)+vec3f(r+v-1.,0.,shear+sparkle-1.)*(.17+.23*white));
  let view=normalize(eye-p);
  let ray=reflect(-view,n);`
const reflected=wgslFn(`fn feederRay(${inputs})->vec3f{
  ${surface}
  return ray;
}`,[field])
const rapids=wgslFn(`fn rapids(${inputs},sun:vec3f,key:vec3f,deep:vec3f,scatter:vec3f,
    skyLight:vec3f,exit:vec3f,amount:f32,widthExtra:f32)->vec3f{
  ${surface}
  let fresnel=.07+.74*pow(1.-abs(dot(view,n)),4.);
  let sky=select(mix(vec3f(.03,.11,.12),vec3f(.51,.8,1.05),smoothstep(-.02,.42,ray.y)),skyLight,skyLight.x>=0.);
  let spec=pow(saturate(dot(ray,sun)),115./(1.+57.*widthExtra*widthExtra));
  let pond=mix(deep,scatter,.28*v+.21*shear+.42*lip+.18*white);
  let surface=mix(pond,sky,fresnel)+key*(3.4*spec);
  let color=mix(surface,vec3f(.87,1.32,1.43)*(.64+.75*detail)*(.3+.7*key),saturate(foam*amount))*(1.-.26*bank);
  if(z< -1.25){return color;}
  return mix(color,lipColor(exit.x,exit.y,exit.z,amount,.3+.7*key),smoothstep(-1.25,0.,z));
}`,[field])

/** Sixty metres of upstream water flowing down +Z into a cascade lip.
 * Rocks are stationary obstacles in world coordinates, specified in metres. */
export interface FeederOptions extends Partial<CascadeSettings> {
  rocks?:readonly FeederRock[]
}

export function createFeeder(scene:Scene,options:FeederOptions={}){
  const {rocks=[]}=options
  const config=cascadeConfig(options)
  const {height,lipZ,width,speed,discharge}=config
  const geometry=channel(width,height,lipZ,rocks)
  const stream=launchStream(config,true)
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const controls={cfg:uniform(new Vector4(height,lipZ,width,speed)),
    time:uniform(0),flow:uniform(discharge),wake:attribute('riverWake','vec3')}
  const born=controls.time.add(positionGeometry.z.sub(lipZ).negate().div(Math.max(.2,speed)).clamp(0,.43))
  const bin=positionGeometry.x.div(width).add(.5).mul(bins-1).round()
  const {velocity:v,surface:lip}=stream.sample(born.mul(hz),bin)
  material.positionNode=chute({...controls,p:positionGeometry,lip,v}) as Node<'vec3'>
  const live=bindLighting(options.lighting),sky=environment(options.lighting)
  const pixel={...controls,p:positionWorld,eye:cameraPosition}
  material.colorNode=rapids({...pixel,exit:varying(vec3(positionGeometry.x,born,lip.y)),sun:live?.sun??vec3(-.6,.64,-.48).normalize(),key:live?.key??vec3(1),
    deep:live?.deep??vec3(.005,.097,.112),scatter:live?.scatter??vec3(.05,.46,.38),
    skyLight:sky?sky(reflected(pixel) as Node<'vec3'>):vec3(-1),
    amount:live?.foam??float(1),widthExtra:live?.roughness??float(0)}) as Node<'vec3'>
  const mesh=new Mesh(geometry,material)
  mesh.name='Cascade feeder'
  scene.add(mesh)
  let disposed=false
  return {
    mesh,
    get time(){return controls.time.value},
    update(_renderer:WebGPURenderer,t:number,{discharge:flow=controls.flow.value}:{discharge?:number}={}){
      if(disposed)throw new Error('Feeder has been disposed')
      if(!Number.isFinite(t)||!Number.isFinite(flow)||flow<.25||flow>1.5)throw new RangeError('Invalid cascade controls')
      stream.update(t,flow)
      controls.time.value=t
      controls.flow.value=flow
    },
    dispose(){
      if(disposed)return
      disposed=true
      mesh.removeFromParent()
      stream.dispose()
      geometry.dispose()
      material.dispose()
    }
  }
}
