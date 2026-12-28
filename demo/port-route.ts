import type {BoatState} from '../src/interaction'

// Two long transits and a slow turn in each basin. The velocity is
// continuous at entry and exit. A periodic analytic path supports seeks.
const length=28,radius=1.8,leg=14,turn=7
export const PORT_PERIOD=2*(leg+turn)
export function portRoute(t:number):BoatState{
  const clock=((t+5.7)%PORT_PERIOD+PORT_PERIOD)%PORT_PERIOD
  const sign=clock<leg+turn?1:-1
  const time=clock%(leg+turn)
  const speed=Math.PI*radius/turn
  if(time<leg){
    const u=time/leg,phase=2*Math.PI*u
    const gain=length-speed*leg
    const z=length*(u-.5)-gain*Math.sin(phase)/(2*Math.PI)
    const vz=(length-gain*Math.cos(phase))/leg
    return {x:sign*radius,z:sign*z,vx:0,vz:sign*vz}
  }
  const a=(time-leg)*Math.PI/turn
  return {x:sign*radius*Math.cos(a),z:sign*(length/2+radius*Math.sin(a)),
    vx:-sign*speed*Math.sin(a),vz:sign*speed*Math.cos(a)}
}
