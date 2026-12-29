import type { Object3D } from 'three/webgpu'
import type { createSpectralProbe } from '../src/spectral/probe'

type Probe=ReturnType<typeof createSpectralProbe>
const rate=30
const dt=1/rate
const radius=13
const keel=5.25,beam=1.72
const limit=(x:number,max:number)=>Math.max(-max,Math.min(max,x))
const smooth=(a:number,b:number,x:number)=>{
  const u=Math.max(0,Math.min(1,(x-a)/(b-a)))
  return u*u*(3-2*u)
}

function route(t:number,turn:number){
  // Integrate speed analytically so seeking never requires replaying a lap.
  const heading=Math.atan2(3,-2)+(7.75*t+2*Math.sin(.34*t))/turn
  const speed=7.75+.68*Math.cos(.34*t)
  const sin=Math.sin(heading),cos=Math.cos(heading)
  return {x:-7.2-turn*cos,z:-10+turn*sin,vx:speed*sin,vz:speed*cos,heading,speed,yawRate:speed/turn}
}

export type VesselTrack = ReturnType<typeof route>
function water(probe:Probe,t:number,track:VesselTrack){
  const {x,z,heading,speed}=track
  const sin=Math.sin(heading),cos=Math.cos(heading)
  const bow=probe.sample(x+keel*sin,z+keel*cos,t).height
  const stern=probe.sample(x-keel*sin,z-keel*cos,t).height
  const port=probe.sample(x+beam*cos,z-beam*sin,t).height
  const starboard=probe.sample(x-beam*cos,z+beam*sin,t).height
  const amid=probe.sample(x,z,t).height
  // Approximate a waterplane integral. Roll toward the centre of the turn,
  // with dynamic lift and a small bow-up trim proportional to speed squared.
  const planing=speed*speed/64
  const lift=.08*planing
  const bank=.23*Math.atan(speed*track.yawRate/9.81)
  const heave=.20*(bow+stern+port+starboard+amid)+lift
  const pitch=limit(Math.atan2(stern-bow,2*keel)-.033*planing,.39)
  const roll=limit(Math.atan2(port-starboard,2*beam)-bank,.49)
  return {heave,pitch,roll,bow}
}

function initialize(probe:Probe,t:number,track:VesselTrack){
  const target=water(probe,t,track)
  return {...target,target,dh:0,dp:0,dr:0,impact:0}
}
type State=ReturnType<typeof initialize>

function advance(probe:Probe,s:State,t:number,track:VesselTrack,gale:boolean):State{
  const target=water(probe,t,track)
  // Three semi-implicit damped spring modes. Relative damping follows the
  // moving waterplane. Absolute damping suppresses short-wave chatter.
  const spring=(key:'heave'|'pitch'|'roll',v:number,omega:number,damping:number)=>{
    const encounter=(target[key]-s.target[key])*rate
    return omega*omega*(target[key]-s[key])+2*damping*omega*((gale?.18:.68)*encounter-v)
  }
  // Ram pressure only acts on entry. As the forefoot emerges there
  // is no support to pull the bow down onto the next wave.
  const immersion=target.bow-s.heave+keel*Math.sin(s.pitch)
  const entry=(target.bow-s.target.bow)*rate-s.dh+s.dp*keel*Math.cos(s.pitch)
  const pressure=gale?smooth(-.32,.41,immersion)*smooth(.36,4.8,entry):0
  const dh=s.dh+dt*Math.max(-9.81,Math.min(22,spring('heave',s.dh,gale?3.45:5.3,gale?.68:.86)+pressure*6.2))
  const dp=s.dp+dt*limit(spring('pitch',s.dp,gale?3.15:5.7,gale?.51:.78)-pressure*1.74,4)
  const dr=s.dr+dt*limit(spring('roll',s.dr,gale?2.82:4.5,gale?.42:.72),4)
  const heave=s.heave+dh*dt
  const pitch=s.pitch+dp*dt
  const roll=s.roll+dr*dt
  // A wave approaching the forefoot splashes only on entry. Measure the
  // closing rate at the moving bow, including its rotational velocity.
  const clearance=heave-keel*Math.sin(pitch)-target.bow
  const closing=(target.bow-s.target.bow)*rate-dh+dp*keel*Math.cos(pitch)
  const slam=smooth(.32,2.9,closing)*(1-smooth(-.03,.43,clearance))
  const impact=Math.max(slam,pressure,s.impact*Math.exp(-dt*(gale?3.5:5.8)))
  return {target,heave,pitch,roll,dh,dp,dr,impact,bow:target.bow}
}

/** Prescribed helm and speed for a 14 m rescue cutter. The root's local
 * +Z points toward the bow and Y=0 is the loaded waterline. Five buoyancy
 * stations drive heave, pitch and roll. Time is absolute, in seconds. */
export function createVesselMotion(root:Object3D,probe:Probe,turn=radius,gale=false){
  if(!Number.isFinite(turn)||turn<=0)throw RangeError('Invalid turn radius')
  const course=(t:number)=>route(t,turn)
  let tick=0
  let a:State|undefined,b:State|undefined
  return {
    update(t:number){
      if(!Number.isFinite(t)||Math.abs(t)>Number.MAX_SAFE_INTEGER/rate-2)throw RangeError('Invalid vessel time')
      const next=Math.floor(t*rate)
      // Pre-roll on a seek. Bound the cost of a background-tab resume.
      if(!a||!b||next<tick||next>tick+rate){
        tick=next-rate
        a=initialize(probe,tick*dt,course(tick*dt))
        b=advance(probe,a,(tick+1)*dt,course((tick+1)*dt),gale)
      }
      while(tick<next){
        tick++
        a=b
        b=advance(probe,a,(tick+1)*dt,course((tick+1)*dt),gale)
      }
      const f=t*rate-next
      const {x,z,vx,vz,heading}=course(t)
      const heave=a.heave+(b.heave-a.heave)*f
      const pitch=a.pitch+(b.pitch-a.pitch)*f
      const roll=a.roll+(b.roll-a.roll)*f
      const impact=a.impact+(b.impact-a.impact)*f
      root.position.set(x,heave,z)
      root.rotation.set(pitch,heading,roll,'YXZ')
      return {x,z,vx,vz,heading,heave,pitch,roll,impact}
    },
  }
}

/** For a live helm we only know the current position. Integrate at 30 Hz and
 * interpolate one tick behind so a throttle change never rewrites history. */
export function createLiveVessel(root:Object3D,probe:Probe,initial:VesselTrack,gale=false){
  let current=initialize(probe,0,initial),previous=current
  return {
    tick(t:number,track:VesselTrack){
      previous=current
      current=advance(probe,current,t,track,gale)
    },
    display(track:VesselTrack,f:number){
      const {x,z,vx,vz,heading}=track
      const blend=(key:'heave'|'pitch'|'roll'|'impact')=>previous[key]+(current[key]-previous[key])*f
      const heave=blend('heave'),pitch=blend('pitch'),roll=blend('roll'),impact=blend('impact')
      root.position.set(x,heave,z)
      root.rotation.set(pitch,heading,roll,'YXZ')
      return {x,z,vx,vz,heading,heave,pitch,roll,impact}
    },
  }
}
