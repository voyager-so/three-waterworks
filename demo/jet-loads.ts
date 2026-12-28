import type { BasinPressure } from '../src/basin/field'

interface Impact { x:number; z:number; vx:number; vy:number; radius:number }

/** Convert the jet's downward momentum flux to a distributed pressure
 * head. Most energy goes into submerged mixing, bubbles and spray. */
export function jetLoads(impacts:readonly Impact[],flow:number,t:number):BasinPressure[]{
  if(!Number.isFinite(flow)||!Number.isFinite(t))throw RangeError('Invalid jet controls')
  if(flow<=0)return []
  return impacts.map(({x,z,vx,vy,radius},i)=>{
    const q=Math.PI*radius*radius*Math.abs(vx)*Math.min(flow,1.5)
    const phase=t*6.1+i*2.3
    const spread=.31+.02*Math.cos(phase)
    const head=.18*q*Math.abs(vy)/(9.81*Math.PI*spread*spread)
    return {
      x:x+.046*Math.cos(phase*2.41),z:z+.063*Math.sin(phase*1.9),
      head:head*(1+.18*Math.sin(phase*2.2)+.12*Math.cos(phase*3.6)),radius:spread,
    }
  })
}

/** Sample slowly varying momentum transfer at 12 Hz. Split a render
 * frame at the exact source boundaries, even at low display rates. */
export function createJetDrive(impacts:readonly Impact[],apply:(loads:BasinPressure[])=>void){
  let tick=0,elapsed=0,lastFlow=0
  const period=1/12
  return (dt:number,flow:number,advance:(seconds:number)=>void)=>{
    if(![dt,flow].every(Number.isFinite)||dt<0)throw RangeError('Invalid jet update')
    const end=elapsed+Math.min(.1,dt)
    if(flow!==lastFlow){
      apply(jetLoads(impacts,flow,elapsed))
      lastFlow=flow
    }
    while((tick+1)*period<=end+1e-10){
      const at=++tick*period
      advance(Math.max(0,at-elapsed))
      elapsed=at
      if(flow>0)apply(jetLoads(impacts,flow,at))
    }
    if(end>elapsed)advance(end-elapsed)
    elapsed=end
  }
}
