import {fordBed} from './ford-bed'
import type {DragSection,HelmPose} from '../src'

const axle=1.3,track=.8,span=12.55
const {sin,cos,atan2}=Math
export const truckSections:DragSection[]=[
  {x:0,z:.07,bottom:.37,width:1.84,length:3.8},
  ...[-track,track].flatMap(x=>[-axle,axle].map(z=>({x,z,bottom:0,width:.31,length:.79}))),
]

/** Average over each contact patch, then fit the suspension plane to
 * all four contacts. X is forward in world axes, local right points -Z. */
function tire(x:number,z:number){
  return (fordBed(x-.15,z)+2*fordBed(x,z)+fordBed(x+.15,z))/4
}
export function ride(x:number,z=0,heading=Math.PI/2){
  const u=sin(heading),v=cos(heading)
  const at=(l:number,w:number)=>tire(x+u*l-v*w,z+v*l+u*w)
  const a=at(-axle,track),b=at(-axle,-track)
  const c=at(axle,track),d=at(axle,-track)
  const pitch=-atan2(c+d-a-b,4*axle)
  const roll=atan2(b+d-a-c,4*track)
  // The hub lies one radius along the road normal. Correct for the
  // slightly shorter horizontal wheel separation on a steep grade.
  const y=(a+b+c+d)*.25+.42*(1/cos(pitch)-1)+.009
  return {y,pitch,roll}
}
export function createFordMotion(){
  const input={throttle:0,rudder:0}
  const limit=(x:number,r:number)=>Math.min(r,Math.max(-r,x))
  let phase=-1.18,manual=false
  const vehicle:HelmPose={x:span*sin(phase),z:0,vx:0,vz:0,speed:0,heading:Math.PI/2,yawRate:0,collision:false}
  let odometer=0
  function pose(){
    return {...vehicle,...ride(vehicle.x,vehicle.z,vehicle.heading),turnRate:vehicle.yawRate,odometer}
  }
  const initial=pose()
  return {
    initial,
    pilot:{
      input,get pose(){return manual?{...vehicle}:undefined},
      engage(){manual=true},
    },
    advance(flow:number){
      const top=7.8*flow
      const oldX=vehicle.x,oldZ=vehicle.z,oldHeading=vehicle.heading
      if(manual){
        const {throttle,rudder}=input
        // Pedal reversal brakes first. With no pedal the truck rolls to rest.
        const stopping=throttle*vehicle.speed<0
        const target=throttle*top*(throttle<0?.63:1)
        const grip=1-.26*Math.max(0,1-Math.abs(oldX)/7)
        const rate=stopping?10:throttle===0?2.6:5.8*grip
        const speed=vehicle.speed+limit(target-vehicle.speed,rate/60)
        // Lane assistance keeps the vehicle between the rocks. The front
        // axle eases back towards straight as it approaches the verge.
        const angle=oldHeading-Math.PI/2
        const steer=rudder*Math.sign(speed)*.24
        const wanted=steer*Math.min(1,Math.max(0,1.25+oldZ*Math.sign(rudder))*2)
        const next=angle+limit(wanted-angle,Math.min(1,Math.abs(speed)/2)*.024)
        vehicle.heading=Math.PI/2+next
        const x=oldX+speed*cos(next)/60,z=oldZ-speed*sin(next)/60
        vehicle.x=limit(x,15.7)
        vehicle.z=x===vehicle.x?limit(z,1.25):oldZ
        vehicle.collision=x!==vehicle.x||z!==vehicle.z
        vehicle.speed=vehicle.x===x?speed:0
      }else{
        phase+=top/(span*60)
        vehicle.x=span*sin(phase)
        vehicle.speed=60*(vehicle.x-oldX)
      }
      vehicle.vx=60*(vehicle.x-oldX)
      vehicle.vz=60*(vehicle.z-oldZ)
      vehicle.yawRate=60*(vehicle.heading-oldHeading)
      odometer+=vehicle.speed/60
      return pose()
    },
  }
}
