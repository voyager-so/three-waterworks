import type { HelmPose } from '../src'
import type { Pilot } from './pilot'

const hz=30
const k=.8/85
const cruise=10
const clamp=(x:number,a:number,b:number)=>Math.max(a,Math.min(b,x))

/** Analytic course through the centre of every navigation gate. */
export function passageRoute(t:number):HelmPose{
  const z=t*cruise
  const angle=(z-50)*k
  const x=12*Math.sin(angle),slope=12*k*Math.cos(angle)
  const vx=cruise*slope
  return {x,z,vx,vz:cruise,speed:Math.hypot(vx,cruise),heading:Math.atan(slope),
    yawRate:-x*k*k*cruise/(1+slope*slope),collision:false}
}

/** Free steering with twin drives. Navigation marks are visual, not colliders. */
export function createPassageHelm(tick:(time:number,pose:HelmPose)=>void){
  let count=0,carry=0,manual=false
  let current=passageRoute(0),previous=current
  const input={throttle:0,rudder:0}
  function drive(p:HelmPose):HelmPose{
    const throttle=clamp(input.throttle,-1,1)
    const force=throttle*(throttle<0?4.8:2.8)
    const speed=clamp(p.speed+(force-.018*p.speed*p.speed-.04*p.speed)/hz,0,12)
    const torque=clamp(input.rudder,-1,1)*(.27+.15*Math.min(1,speed/4))
    const yawRate=p.yawRate+(torque-p.yawRate)*(1-Math.exp(-2.6/hz))
    const heading=p.heading+yawRate/hz
    const vx=speed*Math.sin(heading),vz=speed*Math.cos(heading)
    return {x:p.x+(p.vx+vx)/2/hz,z:p.z+(p.vz+vz)/2/hz,
      heading,vx,vz,speed,yawRate,collision:false}
  }
  function display():HelmPose{
    const mix=(key:keyof Omit<HelmPose,'collision'>)=>previous[key]+(current[key]-previous[key])*carry
    return {x:mix('x'),z:mix('z'),vx:mix('vx'),vz:mix('vz'),speed:mix('speed'),
      heading:mix('heading'),yawRate:mix('yawRate'),collision:false}
  }
  const pilot:Pilot={
    input,
    get pose(){return manual?display():undefined},
    engage(){manual=true},
    step(_renderer,dt){
      if(![dt,input.throttle,input.rudder].every(Number.isFinite)||dt<0||dt>1)throw RangeError('Invalid passage step')
      carry+=dt*hz
      while(carry>=1-1e-9){
        carry=Math.max(0,carry-1)
        const time=++count/hz
        previous=current
        current=manual?drive(previous):passageRoute(time)
        tick(time,current)
      }
    }
  }
  return {pilot,display,get fraction(){return carry},get time(){return Math.max(0,count-1+carry)/hz}}
}
