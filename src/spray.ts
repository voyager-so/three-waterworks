import { type WebGPURenderer,
  DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  MeshBasicNodeMaterial, PlaneGeometry, type Node, type UniformNode,
} from 'three/webgpu'
import { attribute, cameraWorldMatrix, positionGeometry, uv, varying, vec3, wgslFn } from 'three/tsl'
import {grades,presetSun,type WaterLighting} from './optics.js'
import {lightDroplets,type WaterLightingOptions} from './lighting.js'
import { sampleWaves, type WaterStyle } from './waves.js'
import { createContacts } from "./contact.js"
import type { StorageBufferAttribute } from "three/webgpu"
import {boatAt,type BoatInput} from './fleet.js'

/**
 * Ballistic droplet pool. Store only birth state in a ring, then evaluate the
 * trajectory per vertex on the GPU. Expired quads collapse to a point.
 */
export function createSpray(time:UniformNode<'float',number>,{
  style='reef',capacity=8192,shore,elevation=(x,z)=>sampleWaves(x,z,time.value,style),swellScale=1,contactHeight,lighting,drainage=false,
}:{
  style?:WaterStyle; capacity?:number; shore?:StorageBufferAttribute; elevation?:(x:number,z:number)=>number
  swellScale?:number; drainage?:boolean; contactHeight?:(x:number,z:number,t:number)=>number; lighting?:WaterLightingOptions|WaterLighting
}={}){
  if (!Number.isInteger(capacity) || capacity<1) throw new RangeError(`sprayCapacity=${capacity} must be a positive integer`)
  const geometry = new InstancedBufferGeometry()
  const quad = new PlaneGeometry()
  geometry.setIndex(quad.index)
  for (const [name,attr] of Object.entries(quad.attributes)) geometry.setAttribute(name,attr)
  const buffer = () => new InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(DynamicDrawUsage)
  const origin=buffer(), velocity=buffer()
  geometry.setAttribute('birth',origin)
  geometry.setAttribute('impulse',velocity)
  geometry.instanceCount=0
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  // Project the ballistic tangent into the view plane. Short exposures
  // broaden fast drops while keeping the slower mist diffuse.
  const move=wgslFn(`fn droplets(p: vec3f, o: vec4f, v: vec4f, t: f32, cam: mat4x4f) -> vec4f {
    let age=max(0.,t-o.w);
    let drain=${drainage?'v.w>1.':'false'};
    let size=select(v.w,v.w-1.,drain);
    let life=select(clamp(v.y*0.205,0.18,1.4),.24,drain);
    let phase=clamp(age/life,0.,1.);
    let fade=1.-smoothstep(0.46,1.,phase);
    let air=1.-exp(-age);
    let center=o.xyz + vec3f(v.x*air,age*(v.y-4.905*age),v.z*air);
    let mist=size<0.;
    let depth=dot(cam[3].xyz-center,cam[2].xyz);
    let visibility=smoothstep(.18,select(.88,1.72,mist),depth);
    // Limit the apparent diameter at the camera without broadening the mist.
    let width=select(min(size*(1.+phase*.48),(.002+.024*size)*depth),-size*(1.+phase*1.67),mist);
    let extent=width*fade*visibility;
    let velocity=vec3f(v.x*(1.-air),v.y-9.81*age,v.z*(1.-air));
    let tangent=vec2f(dot(cam[0].xyz,velocity),dot(cam[1].xyz,velocity));
    let axis=tangent*inverseSqrt(.08+dot(tangent,tangent));
    let blur=min(extent*2.2,length(tangent)*.008);
    let q=p.xy*extent+axis*dot(axis,p.xy)*blur;
    let lift=select(smoothstep(-.045,.09,center.y-o.y),.72,drain);
    let alpha=fade*visibility*lift*select(extent/max(.0001,extent+.38*blur),.052,mist);
    return vec4f(center+cam[0].xyz*q.x+cam[1].xyz*q.y,alpha);
  }`)
  const motion=move({p:positionGeometry,o:attribute('birth','vec4'),v:attribute('impulse','vec4'),t:time,cam:cameraWorldMatrix}) as Node<'vec4'>
  material.positionNode=motion.xyz
  material.opacityNode=uv().sub(.5).length().mul(2).oneMinus().max(0).pow(1.45).mul(varying(motion.w))
  material.color.set(style==='sunset'?0xfff5ed:style==='storm'?0xc6dce3:0xf4ffff)
  const preset=typeof lighting==='string'?lighting:style
  const grade=grades[preset]
  const fill=preset==='moonlight'?.054:preset==='twilight'?.16:preset==='storm'?.59:.4
  lightDroplets(material,typeof lighting==='string'?undefined:lighting,
    vec3(...presetSun(preset)).normalize(),vec3(...grade.sun).mul(grade.sunPower),fill)
  const mesh=new Mesh(geometry,material)
  mesh.frustumCulled=false
  mesh.renderOrder=4
  let cursor=0, pending=0, seed=934853, lastBirth=-Infinity, disposed=false
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const fractions=new Float64Array(8)
  function emit(x:number,y:number,z:number,vx:number,vy:number,vz:number,
    size=rand()<.1?-(.24+rand()*.49):.019+rand()**3*.045){
    origin.setXYZW(cursor,x,y,z,time.value)
    velocity.setXYZW(cursor,vx,vy,vz,size)
    cursor=(cursor+1)%capacity
    geometry.instanceCount=Math.min(capacity,geometry.instanceCount+1)
    pending=Math.min(capacity,pending+1)
  }
  const contacts=shore?createContacts(shore,emit,{style,swellScale,height:contactHeight}):undefined
  function flush(){
    if(!pending)return
    lastBirth=time.value
    const start=(cursor-pending+capacity)%capacity
    const first=Math.min(capacity-start,pending)
    for(const attr of [origin,velocity]){
      // Hidden meshes and warmup frames may skip GPU uploads.
      if(attr.updateRanges.length>=8){
        attr.clearUpdateRanges()
        attr.addUpdateRange(0,capacity*4)
      }else attr.addUpdateRange(start*4,first*4)
      if(pending>first)attr.addUpdateRange(0,(pending-first)*4)
      attr.needsUpdate=true
    }
    pending=0
  }
  return {
    mesh,
    drip(x:number,y:number,z:number,vx:number,vy:number,vz:number){
      if(disposed)throw Error('Spray disposed')
      if(drainage&&[x,y,z,vx,vy,vz].every(Number.isFinite))emit(x,y,z,vx,Math.min(0,vy),vz,1.005+rand()*.012)
    },
    flush,
    splash(x:number,z:number,strength=1){
      if(disposed)throw Error('Spray disposed')
      if(![x,z,strength].every(Number.isFinite)||strength<=0)return
      const h=elevation(x,z)
      const scale=Math.min(2,Math.sqrt(strength))
      for(let i=0;i<640*scale;i++){
        const angle=rand()*Math.PI*2, speed=(.55+rand()*3.1)*scale
        const dx=Math.cos(angle),dz=Math.sin(angle)
        emit(x+dx*.18,h,z+dz*.18,dx*speed,(1.5+rand()*4)*scale,dz*speed)
      }
      flush()
    },
    step(_renderer:WebGPURenderer,dt:number,{boat:boats=null}:{boat?:BoatInput}={}){
      if(disposed)throw Error('Spray disposed')
      if(!Number.isFinite(dt)||dt<=0)return
      // All billboards have collapsed after the shader's maximum lifetime.
      // Restart at slot zero since draw count covers a contiguous prefix.
      if(geometry.instanceCount>0&&time.value-lastBirth>1.4){
        geometry.instanceCount=0
        cursor=0
      }
      contacts?.(time.value,Math.min(dt,.05))
      const n=boats&& !('x' in boats)?Math.min(8,boats.length):1
      for(let slot=0;slot<n;slot++){
        const boat=boatAt(boats,slot)
        if(!boat)continue
        const {x,z,vx,vz}=boat
        const speed=Math.hypot(vx,vz)
        if(![x,z,speed].every(Number.isFinite)||speed<.3)continue
        const dx=vx/speed,dz=vz/speed
        fractions[slot]+=Math.min(.05,dt)*Math.min(9000,speed*880)
        const probe=(u:number,v:number)=>elevation(x+dx*u-dz*v,z+dz*u+dx*v)
        const h=probe(0,0), slope=(probe(1,0)-probe(-1,0))*.5
        const cross=(probe(0,.65)-probe(0,-.65))/1.3
        while(fractions[slot]>=1){
          fractions[slot]--
          const sign=rand()>.5?1:-1, along=rand()*2.7-1.7
          const spread=sign*(.57+rand()*.18), kick=sign*(1+rand()*3.5)
          const drift=speed*(rand()*.7-.2)
          emit(x+dx*along-dz*spread,h+slope*along+cross*spread+.02,z+dz*along+dx*spread,
            dx*drift-dz*kick, .45+rand()**2*Math.min(speed*.6,3),dz*drift+dx*kick)
        }
      }
      flush()
    },
    dispose(){
      if(disposed)return
      disposed=true
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
    },
  }
}
