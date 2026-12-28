import { sphereBuoyancy, type BuoyancySample } from '../src/buoyancy'
import { sampleWavesAt, type WaterStyle } from '../src/waves'

// Three constrained degrees of freedom. Mooring fixes XZ and yaw. Four
// disjoint floats form a diamond about the pole, with ballast below them.
// Small angles let us solve the two restoring moments independently.
const rate=120, dt=1/rate
const arm=.20,radius=.14,ballast=.075
const offsets=[[arm,0],[-arm,0],[0,arm],[0,-arm]]
const mass=offsets.length*1000*2*Math.PI*radius**3/3
const inertia=mass*.09
const limit=(a:number)=>Math.max(-.48,Math.min(.48,a))
export function createMooring(x:number,z:number,style:WaterStyle,sample=sampleWavesAt){
  let tick=-1,y=0,rx=0,rz=0,vy=0,wx=0,wz=0
  let result:BuoyancySample|undefined
  const config={dragCoefficient:1.4,dt,effectiveMass:mass/offsets.length}
  function advance(t:number){
    let force=-9.81*mass,mx=0,mz=0
    for(const [a,b] of offsets){
      const cx=x+a,cz=z+b
      const water=sample(cx,cz,t,style)
      result=sphereBuoyancy({
        radius,center:{x:cx,y:y+rz*a-rx*b,z:cz},
        velocity:{x:-wz*ballast,y:vy+wz*a-wx*b,z:wx*ballast},
        angularVelocity:{x:wx,y:0,z:wz},
      },water,config,result)
      const f=result.force
      const dy=result.point.y-y+ballast
      force+=f.y
      mx+=dy*f.z-(b+rx*ballast)*f.y
      mz+=(a-rz*ballast)*f.y-dy*f.x
    }
    // Linear damping approximates radiation losses and mooring friction.
    vy=(vy+dt*force/mass)/(1+dt*2.1)
    wx=(wx+dt*mx/inertia)/(1+dt*4.5)
    wz=(wz+dt*mz/inertia)/(1+dt*4.5)
    y+=dt*vy
    rx=limit(rx+dt*wx)
    rz=limit(rz+dt*wz)
    if(Math.abs(rx)===.48)wx=0
    if(Math.abs(rz)===.48)wz=0
  }
  return (t:number)=>{
    if(!Number.isFinite(t))throw RangeError('Invalid buoy time')
    const target=Math.round(t*rate)
    if(!Number.isSafeInteger(target))throw RangeError('Buoy time outside tick range')
    if(tick===-1||target<tick||target-tick>rate/2){
      // Reset after seeking instead of replaying the entire ocean.
      tick=target
      const water=sample(x,z,tick/rate,style)
      y=water.height
      vy=water.velocity.y
      rx=limit(water.normal.z)
      rz=limit(-water.normal.x)
      wx=wz=0
    }
    while(tick<target)advance(++tick/rate)
    return {y,rx,rz}
  }
}
