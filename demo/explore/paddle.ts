import type {HelmPose} from '../../src/helm'

// Feather the blades when coasting. Integrate phase so changing cadence
// never teleports an immersed blade to the other side of the boat.
export function createPaddler(x:number,z:number,heading:number){
  const input={throttle:0,rudder:0}
  const pose:HelmPose={x,z,heading,speed:0,vx:0,vz:0,yawRate:0,collision:false}
  let phase=.4,reach=0
  function tick(){
    const {throttle,rudder}=input
    const effort=Math.max(Math.abs(throttle),.84*Math.abs(rudder))
    reach+=(Math.min(1,effort*3)-reach)*.19
    phase+=(throttle<0?-1:1)*(.58+.6*effort)/60
    const pull=.36+1.28*Math.cos(phase*Math.PI*1.25)**2
    pose.speed+=(1.67*throttle*pull-pose.speed*(.24+.16*Math.abs(pose.speed)))/60
    pose.yawRate+=(rudder*.95-pose.yawRate)*.075
    pose.heading+=pose.yawRate/60
    pose.vx=pose.speed*Math.sin(pose.heading)
    pose.vz=pose.speed*Math.cos(pose.heading)
    pose.x+=pose.vx/60
    pose.z+=pose.vz/60
  }
  return {input,pose,tick,get phase(){return phase},get reach(){return reach}}
}
