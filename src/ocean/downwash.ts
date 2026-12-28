/** Hub pose and world-space velocity in metres and seconds. Height is
 * clearance above the mean surface. Intensity scales nominal thrust. */
export interface RotorState {
  x:number
  z:number
  height:number
  vx:number
  vz:number
  radius?:number
  intensity?:number
}

export interface DownwashFootprint {
  x:number
  z:number
  vx:number
  vz:number
  height:number
  /** Mean radius and standard deviation of the annular wall jet, in m. */
  radius:number
  width:number
  /** Characteristic jet speed (m/s), before local gust variation. */
  airSpeed:number
  intensity:number
  time:number
  /** Stagnation pressure divided by water density, in m²/s². */
  pressure:number
}

function smooth(a:number,b:number,v:number){
  const f=Math.min(1,Math.max(0,(v-a)/(b-a)))
  return f*f*(3-2*f)
}

export function validatedRotor({x,z,height,vx,vz,radius=6.7,intensity=1}:RotorState):Required<RotorState>{
  if(![x,z,height,vx,vz,radius,intensity].every(Number.isFinite)||radius<.25||radius>50||
      height<0||height>500||intensity<0||intensity>2||Math.hypot(vx,vz)>120)
    throw RangeError('Invalid rotor state')
  return {x,z,height,vx,vz,radius,intensity}
}

/** A contracted slipstream spreads as it descends. Approximate momentum
 * conservation gives U proportional to 1/r. Account for the time taken
 * to reach the water so the footprint trails a translating hub. */
export function downwashFootprint(state:RotorState,time:number):DownwashFootprint{
  if(!Number.isFinite(time))throw RangeError('Invalid downwash time')
  const {x,z,height,vx,vz,radius:r,intensity}=validatedRotor(state)
  const core=r*Math.SQRT1_2
  const radius=core+.165*height
  const width=.22*r+.055*height
  const jet=30*Math.sqrt(intensity)
  const airSpeed=jet*core/radius/Math.sqrt(1+(vx*vx+vz*vz)/361)
  const lag=height/Math.max(9,.5*(jet+airSpeed))
  const pressure=.5*1.225/1025*airSpeed**2*(1+.13*Math.sin(time*3.2))
  return {x:x-vx*lag,z:z-vz*lag,height,vx,vz,radius,width,airSpeed,intensity,time,pressure}
}

/** Local wind and carrier flow for placing airborne spray. With cellSize>0
 * the acceleration uses east/north staggered pressure differences, matching
 * the interaction solver. With zero it uses the analytic gradient. */
export function sampleDownwash(f:DownwashFootprint,x:number,z:number,cellSize=0){
  if(![x,z,cellSize].every(Number.isFinite)||cellSize<0)throw RangeError('Invalid wash sample')
  const dx=x-f.x,dz=z-f.z,r=Math.hypot(dx,dz)
  if(r>3*f.radius||f.airSpeed===0)return {windX:0,windZ:0,airSpeed:0,foam:0,lift:0,ax:0,az:0}
  const nx=dx/Math.max(.001,r),nz=dz/Math.max(.001,r)
  const t=f.time
  const axis=nx*Math.cos(.62*t)+nz*Math.sin(.62*t)
  const lobes=axis*(4*axis*axis-3)
  const luff=2*nx*nz
  const offset=(r-f.radius)/f.width-.32*lobes-.18*luff
  // Surface gust fronts move outwards at about 4 m/s.
  const pulse=Math.sin(1.36*r-5.44*t+lobes+.6*luff)
  const airSpeed=f.airSpeed*Math.exp(-.5*offset*offset)*smooth(.18,.64,r/f.radius)*
    (.92+.18*pulse+.09*lobes)
  const windX=(nx-.08*nz)*airSpeed
  const windZ=(nz+.08*nx)*airSpeed
  const foam=smooth(9,23,airSpeed)*(.68+.32*pulse)
  const lift=airSpeed*(.115+.046*pulse)
  const k=1.6/(f.radius*f.radius),p=f.pressure*Math.exp(-k*r*r)
  const drag=.008*1.225/(1025*.9)*airSpeed
  const gradient=(d:number)=>cellSize>0?p*(1-Math.exp(-k*cellSize*(2*d+cellSize)))/cellSize:2*k*p*d
  return {windX,windZ,airSpeed,foam,lift,ax:gradient(dx)+drag*windX,az:gradient(dz)+drag*windZ}
}
