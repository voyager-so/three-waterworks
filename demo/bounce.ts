import {createParticleField} from '../src/particles/field'
import {createImpactorBody} from '../src/particles/impactor-body'

const mass=610,level=1.58
export function createBounce(spacing?:number,anisotropy=false){
  const field=createParticleField({
    spacing,anisotropy,impactor:true,reaction:true,aeration:true,
    fill:[{min:[-3,0,-2],max:[3,level,2]}],
  })
  const body=createImpactorBody(field,{
    mass,distribute:true,velocity:[-1.28,0,.31],maxAge:.18,maxAcceleration:34,damping:.59,restitution:.28,
  })
  const sphere=()=>field.impact()
  let shots=0
  // Apply a momentum increment. Preserve incoming drift, including recoil.
  function launch(power:number,x?:number,z?:number){
    const p=sphere()
    const dx=(x??(p.x>0?-2.1:2.1))-p.x
    const dz=(z??((shots%2===0?1:-1)*.85))-p.z
    const scale=mass*3.6*power/Math.max(.4,Math.hypot(dx,dz))
    body.applyImpulse(dx*scale,mass*3.25*power,dz*scale)
    shots++
  }
  function readings(power:number){
    const sample=body.lastReaction
    const age=sample?Math.round((field.time-sample.time)*1000):0
    const load=sample&&age<=180?(sample.force[1]/1000).toFixed(1)+' kN · '+age+' ms':'waiting'
    return mass+' kg · '+Math.hypot(...body.velocity).toFixed(1)+' m/s · Lift '+load+
      ' · Launch ×'+power.toFixed(2)+' · Tap water to aim'
  }
  async function sync(){
    await body.pending
    if(body.error)throw body.error
  }
  return {mode:'cpu' as const,field,body,launch,sphere,readings,sync,level}
}

export function createGPUBounce(spacing?:number,anisotropy=false){
  const field=createParticleField({
    spacing,anisotropy,aeration:true,
    gpuBody:{mass,velocity:[-1.28,0,.31],maxAcceleration:34,damping:.59,restitution:.28},
    fill:[{min:[-3,0,-2],max:[3,level,2]}],
  })
  let shots=0
  // Direction from the fixed tank centre. Steering never reads back a pose.
  function launch(power:number,x?:number,z?:number){
    const sign=shots++%2===0?1:-1
    const dx=x??-2.1*sign,dz=z??.85*sign
    const scale=mass*3.6*power/Math.max(.4,Math.hypot(dx,dz))
    field.applyImpactorImpulse(dx*scale,mass*3.25*power,dz*scale)
  }
  function readings(power:number){
    return mass+' kg · 120 Hz GPU solver · Launch ×'+power.toFixed(2)+' · Tap to steer from tank centre'
  }
  return {mode:'gpu' as const,field,body:undefined,launch,readings,level}
}
