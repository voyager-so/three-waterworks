import type { WebGPURenderer } from 'three/webgpu'
import type { Rock } from './interaction.js'

export interface HelmStart {
  x:number
  z:number
  /** Radians. Zero is +Z. Positive rotates toward +X. */
  heading:number
  /** Forward speed in metres per second. */
  speed:number
}

export interface HelmInput {
  /** [-1,1]. Negative brakes, zero coasts, positive opens the throttle. */
  throttle:number
  /** [-1,1]. Positive turns to port, toward +X when facing +Z. */
  rudder:number
}

export interface HelmPose extends HelmStart {
  vx:number
  vz:number
  /** Radians per second, signed as heading. */
  yawRate:number
  /** Touching an obstacle or the boundary on the latest physics tick. */
  collision:boolean
}

const HZ=120, TOP_SPEED=8, MAX_YAW=1.26
const BOW=2.32, STERN=-2.45, RADIUS=.76+.10
const MAX_TRAVEL=.14
const clamp=(v:number,lo:number,hi:number)=>Math.max(lo,Math.min(hi,v))

/**
 * Drive a +Z-facing launch inside a square of half-width bounds. Supply the
 * complete list of static circular colliders, including any buoys. Positions
 * are in metres. Start fully in bounds and clear of all obstacles.
 *
 * Inputs are held for each elapsed tick. Long pauses advance by at most one
 * second per call. The returned velocity is through-water forward speed for
 * the wake, excluding contact corrections. At rest keep using heading.
 */
export interface HelmOptions {
  rocks?:readonly Rock[]
  bounds?:number
  /** Full throttle speed in metres per second, 1–12. Defaults to 8. */
  maxSpeed?:number
}

export function createHelm(initial:HelmStart,{rocks=[],bounds=22,maxSpeed=TOP_SPEED}:HelmOptions={}){
  let {x,z,heading,speed}=initial
  if(!Number.isFinite(maxSpeed)||maxSpeed<1||maxSpeed>12)throw new RangeError('Invalid helm top speed')
  const thrust=maxSpeed*(.18+.03375*maxSpeed)
  if(![x,z,heading,speed,bounds].every(Number.isFinite)||speed<0||speed>maxSpeed||bounds<3.32)
    throw new RangeError('Invalid helm start or bounds')
  const obstacles=rocks.map(({x,z,radius})=>{
    if(![x,z,radius].every(Number.isFinite)||radius<=0)throw new RangeError('Invalid obstacle')
    return {x,z,radius:radius+RADIUS}
  })
  heading=Math.atan2(Math.sin(heading),Math.cos(heading))
  let yawRate=0,ticks=0,completed=0,collision=false
  let px=x,pz=z,blocking=0

  // Project the *whole* centreline capsule, including its rotating ends.
  // A later projection may push into an earlier contact, so verify again.
  function project(fx:number,fz:number,passes:number){
    const limit=bounds-RADIUS
    const minX=-limit-Math.min(fx*BOW,fx*STERN),maxX=limit-Math.max(fx*BOW,fx*STERN)
    const minZ=-limit-Math.min(fz*BOW,fz*STERN),maxZ=limit-Math.max(fz*BOW,fz*STERN)
    for(let pass=0;pass<=passes;pass++){
      const cx=clamp(px,minX,maxX),cz=clamp(pz,minZ,maxZ)
      let touched=px!==cx||pz!==cz
      if(px!==cx)blocking=Math.max(blocking,Math.sign(px-cx)*fx)
      if(pz!==cz)blocking=Math.max(blocking,Math.sign(pz-cz)*fz)
      px=cx
      pz=cz
      for(const {x:ox,z:oz,radius} of obstacles){
        const rx=px-ox,rz=pz-oz
        if(Math.abs(rx)>radius-STERN||Math.abs(rz)>radius-STERN)continue
        const s=clamp(-(rx*fx+rz*fz),STERN,BOW)
        const dx=rx+s*fx,dz=rz+s*fz
        const d2=dx*dx+dz*dz
        if(d2>=radius*radius)continue
        if(d2<1e-16)return false
        touched=true
        const d=Math.sqrt(d2),push=(radius-d+1e-7)/d
        px+=push*dx
        pz+=push*dz
        blocking=Math.max(blocking,-(dx*fx+dz*fz)/d)
      }
      if(!touched)return true
      collision=true
    }
    return false
  }
  if(!project(Math.sin(heading),Math.cos(heading),0))throw new RangeError('Launch starts in contact')

  function tick(throttle:number,rudder:number){
    const drive=throttle*(throttle<0?6.7:thrust)
    speed=clamp(speed+(drive-speed*(.18+.03375*speed))/HZ,0,maxSpeed)
    // Twin drives can pivot at rest. Steering builds progressively under way.
    const target=rudder*(.66+(MAX_YAW-.66)*Math.min(speed/3,1))
    yawRate+=(target-yawRate)*.069
    const turn=yawRate/HZ
    const next=heading+turn
    const fx=Math.sin(next),fz=Math.cos(next)
    px=x+Math.sin(heading+.5*turn)*speed/HZ
    pz=z+Math.cos(heading+.5*turn)*speed/HZ
    collision=false
    blocking=0
    // At the midpoint of any accepted sweep, even the stern moves by
    // at most (.14 + 2.45*1.26/120)/2 < .10 m from its nearest endpoint.
    // Both endpoints have a .10 m skin. Reject excessive corrections and
    // unsolved multiple contacts, keeping the previous known-clear pose.
    if(!project(fx,fz,10)||Math.hypot(px-x,pz-z)>MAX_TRAVEL){
      speed=yawRate=0
      collision=true
      return
    }
    x=px
    z=pz
    heading=next
    // Shed normal momentum on a strike. Glancing contacts slide and retain
    // steerage, an end-on impact stops the propulsive wake immediately.
    speed*=Math.max(0,1-blocking*blocking)
  }

  function pose():HelmPose{
    return {x,z,heading,speed,yawRate,collision,vx:speed*Math.sin(heading),vz:speed*Math.cos(heading)}
  }
  function step(_renderer:WebGPURenderer,dt:number,{throttle=0,rudder=0}:Partial<HelmInput>={}):HelmPose{
    if(![dt,throttle,rudder].every(Number.isFinite)||dt<0)throw new RangeError('Invalid helm step')
    throttle=clamp(throttle,-1,1)
    rudder=clamp(rudder,-1,1)
    ticks+=Math.min(dt,1)*HZ
    const count=Math.floor(ticks+1e-9)
    ticks=Math.max(0,ticks-count)
    for(let i=0;i<count;i++)tick(throttle,rudder)
    completed+=count
    return pose()
  }
  return {pose,step,get time(){return completed/HZ}}
}
