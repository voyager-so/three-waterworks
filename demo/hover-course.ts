import { Vector3 } from 'three/webgpu'

/** Heading is clockwise from +Z. The aircraft slides sideways to keep the
 * hoist side clear, then slows over the recovery site. Repeats every 40s. */
const omega=2*Math.PI/40
export function sortie(t:number){
  const a=omega*t
  const x=12*(1-Math.cos(a))
  const z=-4.6*Math.sin(2*a)
  const vx=12*omega*Math.sin(a)
  const vz=-9.2*omega*Math.cos(2*a)
  const heading=-.64+.34*Math.sin(a)
  return {x,z,vx,vz,heading}
}

/** The player's lever sets a height target. Exact critically damped response
 * avoids abrupt changes in the downwash footprint. */
export function createHoverCourse(){
  const hub=new Vector3()
  let height=10.6,rate=0
  function advance(time:number,dt:number,lever:number){
    const target=7+7.2*(1.5-lever)
    const d=height-target,u=rate+d
    const e=Math.exp(-dt)
    height=target+(d+dt*u)*e
    rate=(rate-dt*u)*e
    const flight=sortie(time)
    const heave=.21*Math.sin(time*.84)+.105*Math.sin(time*1.45)
    hub.set(flight.x,height+heave,flight.z)
    // Lower the rescue strop over the waves on the near leg. The 1.62 m
    // offset accounts for the winch mount and the hook below the cable.
    const reach=.5+.5*Math.cos(time*omega*2)
    const length=1.15+(hub.y-1.62-1.15-.94)*reach*reach
    return {...flight,hub,length}
  }
  return {advance}
}
