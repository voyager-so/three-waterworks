import type {createSpray} from '../src/spray'
import type {Node,Scene} from 'three/webgpu'
import {attribute,texture3D,uniform,vec3,wgslFn} from 'three/tsl'
import {flight,sprayCloud,sprayParticles} from '../src/spray-cloud'
import {noiseVolume} from '../src/noise-volume'

// Emitters retain their own launch data. All contribute to the same optical
// thickness, including where neighbouring boats cross in front of one another.
export function sprayField(scene:Scene,sun:Node<'vec3'>,tint:Node<'vec3'>,high=true){
  const noise=noiseVolume(),volume=texture3D(noise)
  const sources:ReturnType<typeof sprayParticles>[]=[]
  let cloud:ReturnType<typeof sprayCloud>|undefined
  return {
    high,
    add(count:number,sample:Node<'mat3'>,pivot:Node<'vec3'>=vec3(0),shutter?:number,mist?:Node<'bool'>){
      const source=sprayParticles(count,sample,volume,pivot,shutter,high?mist:undefined)
      if(!cloud)cloud=sprayCloud(scene,source,high,undefined,sun,tint,true)
      else sources[0].parent!.add(source)
      sources.push(source)
      return source
    },
    update(){
      if(cloud)cloud.mesh.visible=sources.some(s=>s.visible&&s.geometry.instanceCount>0)
    },
    dispose(){
      cloud?.dispose()
      for(const source of sources.slice(1)){
        source.removeFromParent()
        source.geometry.dispose()
        source.material.dispose()
      }
      noise.dispose()
    },
  }
}

// Reuse the world-space launch ring for hull drainage and local impacts.
// Only the optical field draws these births.
const drop=wgslFn(`fn ringDrop(o:vec4f,v:vec4f,t:f32)->mat3x3f{
  let age=t-o.w;
  let drain=v.w>1.;
  let mist=v.w<0.;
  let life=select(clamp(v.y*.205,.18,1.4),.24,drain);
  if(age<0.||age>=life){return mat3x3f();}
  let size=select(v.w,v.w-1.,drain);
  let fade=(1.-smoothstep(.46,1.,age/life))*smoothstep(0.,.014,age);
  let radius=select(size*(.43+.47*smoothstep(.04,.064,size)),-size*(.51+.57*age),mist);
  return sprayFlight(o.xyz,v.xyz,age,select(.65,3.2,mist),vec3f(-2.,0.,.6),radius,
    fade*select(1.2,.054,mist));
}`,[flight])

export function sprayRing(field:ReturnType<typeof sprayField>,mesh:ReturnType<typeof createSpray>['mesh'],pivot:Node<'vec3'>){
  const time=uniform(0)
  const sample=drop(attribute('birth','vec4'),attribute('impulse','vec4'),time) as Node<'mat3'>
  const source=field.add(0,sample,pivot)
  for(const name of ['birth','impulse'])source.geometry.setAttribute(name,mesh.geometry.getAttribute(name))
  mesh.removeFromParent()
  return (t:number,enabled:boolean)=>{
    time.value=t
    source.visible=enabled
    source.geometry.instanceCount=mesh.geometry.instanceCount
    field.update()
  }
}
