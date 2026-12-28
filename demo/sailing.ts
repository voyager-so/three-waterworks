import {Matrix4,Vector3,Euler} from 'three/webgpu'
import {createHydrostatics} from '../src/hydrostatics'
import type {Rock} from '../src/interaction'
import type {HelmInput,HelmPose} from '../src/helm'
import {sloopHull} from './sloop-hull'

const {hypot,abs,atan2,max,min,cos,sin,sign}=Math
const clamp=(a:number,b:number)=>max(-b,min(b,a))
const weight=1919.015*9.81,dt=1/60
const salt={density:1025}
export const sloopCenter=new Vector3(0,-.02,-.362410681)
export const sailingRadius=24.2
const level=()=>0

/** Reduced-order demonstration of hydrostatic forces. Integrate in a
 * yaw-aligned frame (small pitch and heel), with diagonal added mass.
 * The electric auxiliary keeps the boat moving through the no-sail zone. */
export function createSailing(wave:(x:number,z:number,t:number)=>number=level,start={x:-10,z:-7},chart?:readonly Rock[]){
  const geometry=sloopHull()
  const hydro=createHydrostatics(geometry)
  geometry.dispose()
  const center=new Vector3(start.x,-.02,start.z)
  const matrix=new Matrix4(),origin=new Vector3(),rotation=new Euler(0,-.61,0,'YXZ')
  const motion:HelmPose={x:center.x,z:center.z,heading:-.61,speed:2.7,vx:-1.547,vz:2.213,collision:false,yawRate:0}
  let pitchRate=0,heelRate=0,up=0,time=0
  const sail={angle:1,fill:0,wind:0,apparent:0,drive:0,side:0}
  const input:HelmInput={throttle:0,rudder:0}
  let manual=false
  function pose(){
    matrix.makeRotationFromEuler(rotation)
    origin.copy(sloopCenter).applyMatrix4(matrix).negate().add(center)
    matrix.setPosition(origin)
    motion.x=origin.x
    motion.z=origin.z
  }
  pose()
  // Sample after integration so the HUD and wake use the visible pose.
  // Reuse those loads as the start of the next fixed step.
  const elevation=(x:number,z:number)=>wave(x,z,time)
  let sampled=elevation
  const loads=hydro.evaluate(matrix,center,elevation,salt)
  const stats={displacement:loads.volume,wetArea:loads.wetArea,pitchMoment:0,heelMoment:0,verticalForce:0}
  function tick(height:(x:number,z:number)=>number=elevation,wind=8){
    const {heading,speed,yawRate,vx,vz}=motion
    const u=sin(heading),v=cos(heading)
    const leeway=v*vx-u*vz
    if(height!==sampled)hydro.evaluate(matrix,center,height,salt)
    const {force,torque,wetArea}=loads
    // Apparent wind points downwind in local axes. Flip lift on the
    // opposite tack. At the bow the sails luff, astern they act as drag.
    const wx=wind*v-leeway,wz=wind*u-speed
    const apparent=hypot(wx,wz)
    const beta=atan2(abs(wx),-wz)
    const power=min(1,max(0,(beta-.47)/.47))
    const lift=power*min(1.12,1.62*sin(beta))*sign(wx)
    const drag=.055+.17*power+1.08*max(0,-cos(beta))**2
    const cp=cos(rotation.x),sp=sin(rotation.x),ch=cos(rotation.z),sh=sin(rotation.z)
    const pressure=.5*1.225*22.6*apparent*ch**2
    const side=pressure*(wx*drag-wz*lift)
    const drive=pressure*(wz*drag+wx*lift)
    sail.fill=power*min(1,apparent/5)
    sail.angle+=clamp(clamp(.53*beta*sign(wx),1.39)-sail.angle,2.9*dt)
    sail.fill*=min(1,abs(sail.angle)*3.2)
    sail.apparent=apparent
    sail.wind=wind
    sail.drive=drive
    sail.side=side
    // Keel resists leeway. Force is below the waterline and adds to
    // heeling moment. Hull wave resistance grows steeply beyond 3 m/s.
    const wet=min(1,wetArea/6)
    const keel=-(820+1770*abs(speed)+2100*abs(leeway))*leeway*wet
    const resistance=wet*speed*(46+48*abs(speed)+6.4*abs(speed)**3)
    const radial=clamp((hypot(center.x,center.z)-13)*.15,1.2)
    const target=atan2(center.z-radial*center.x,-center.x-radial*center.z)
    const error=atan2(sin(target-heading),cos(target-heading))
    const turn=manual ? .56*input.rudder:clamp(1.48*error+.22-.12*yawRate,.46)
    const thrust=manual?(input.throttle<0?clamp(-3900*speed,2300):input.throttle*1650):clamp(1250*(2.76-speed)-drive+resistance,1550)
    const forward=drive+thrust-resistance+u*force.x+v*force.z
    const transverse=side+keel+v*force.x-u*force.z

    // Diagonal rotational drag and heave damping. The hydrostatic
    // restoring terms come exclusively from the wet triangles.
    stats.verticalForce=force.y-weight
    // In the yaw frame, mast up is (-sh, cp*ch, sp*ch). Project
    // r × F onto pitch X and the YXZ heel axis (0, -sp, cp).
    stats.pitchMoment=v*torque.x-u*torque.z+4.01*cp*ch*drive
    stats.heelMoment=cp*(u*torque.x+v*torque.z)-sp*torque.y+
      ch*(.78*keel-4.01*side)-4.01*sp*sh*drive
    up+=dt*(stats.verticalForce-wet*14800*up)/3550
    pitchRate+=dt*(stats.pitchMoment-wet*29900*pitchRate)/12100
    heelRate+=dt*(stats.heelMoment-wet*5290*heelRate)/2920
    const rudder=clamp((turn-yawRate)*27300,10000)
    motion.yawRate+=dt*(torque.y+rudder+side*.11)/9640
    motion.heading+=dt*motion.yawRate
    rotation.set(rotation.x+dt*pitchRate,motion.heading,rotation.z+dt*heelRate,'YXZ')
    motion.vx+=dt*(u*forward/2210+v*transverse/3100)
    motion.vz+=dt*(v*forward/2210-u*transverse/3100)
    center.x+=motion.vx*dt
    center.z+=motion.vz*dt
    center.y+=up*dt
    const radius=hypot(center.x,center.z)
    const limit=chart?82:sailingRadius
    motion.collision=radius>limit
    if(motion.collision){
      // Soft circular training boundary. Remove outward velocity only.
      const x=center.x/radius,z=center.z/radius
      center.x=x*limit
      center.z=z*limit
      const out=max(0,x*motion.vx+z*motion.vz)
      motion.vx-=out*x
      motion.vz-=out*z
    }
    // A circle about the mass centre encloses both overhangs at any
    // heading. Retain tangential velocity so a glancing tack slides clear.
    if(chart)for(const rock of chart){
      const dx=center.x-rock.x,dz=center.z-rock.z
      const clearance=rock.radius+4.1
      if(dx*dx+dz*dz>=clearance*clearance)continue
      const d=hypot(dx,dz),x=d?dx/d:1,z=d?dz/d:0
      center.x=rock.x+x*clearance
      center.z=rock.z+z*clearance
      const into=min(0,x*motion.vx+z*motion.vz)
      motion.vx-=into*x
      motion.vz-=into*z
      motion.collision=true
    }
    motion.speed=sin(motion.heading)*motion.vx+cos(motion.heading)*motion.vz
    pose()
    time+=dt
    hydro.evaluate(matrix,center,height,salt)
    sampled=height
    stats.displacement=loads.volume
    stats.wetArea=loads.wetArea
  }
  return {matrix,origin,rotation,center,motion,stats,sail,tick,elevation,get time(){return time},
    pilot:{input,engage(){manual=true},get pose(){return manual?motion:undefined}}}
}
