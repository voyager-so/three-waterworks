/** Structural vector type. Plain objects and Three.js Vector3 both work. */
export interface BuoyancyVector {
  x:number
  y:number
  z:number
}

export interface BuoyancySphere {
  /** Metres. World axes use +Y up. */
  radius:number
  center:BuoyancyVector
  /** World velocity of this sphere's center in m/s, including body rotation. */
  velocity:BuoyancyVector
  /** Body angular velocity in world rad/s. Used to evaluate drag at the
   * submerged centroid, which is usually below the sphere's center. */
  angularVelocity?:BuoyancyVector
}

export interface BuoyancyWater {
  /** Elevation in metres at the sphere's center XZ. */
  height:number
  /** World fluid velocity in m/s. Defaults to still water. */
  velocity?:BuoyancyVector
}

export interface BuoyancyOptions {
  /** Fluid density in kg/m³. Defaults to 1000. */
  density?:number
  /** Magnitude of downward gravity in m/s². Defaults to 9.81. */
  gravity?:number
  /** Dimensionless quadratic drag coefficient. Defaults to 0.47. */
  dragCoefficient?:number
  /** Supply both dt (seconds) and effectiveMass (kg) for impulse-limited
   * drag. Omit both for the instantaneous force. */
  dt?:number
  /** Effective mass assigned to this contact, not the entire body's
   * mass repeated at every sphere. See the integration guide. */
  effectiveMass?:number
}

export interface BuoyancySample {
  /** Displaced volume in m³ and fraction of the sphere submerged. */
  volume:number
  fraction:number
  /** Center of displaced volume, or the bottom point when dry. */
  point:BuoyancyVector
  /** Total water force in N at point, including lift and drag. */
  force:BuoyancyVector
  /** Drag component of force, in N. */
  drag:BuoyancyVector
  /** Upward component due to hydrostatic pressure alone, in N. */
  lift:number
}

export interface BuoyancySum {
  /** World-space force in N. */
  force:BuoyancyVector
  /** World-space moment about the chosen center of mass, in N·m. */
  torque:BuoyancyVector
}

function finite(v:BuoyancyVector){
  return Number.isFinite(v.x)&&Number.isFinite(v.y)&&Number.isFinite(v.z)
}

function set(v:BuoyancyVector,x:number,y:number,z:number){
  v.x=x
  v.y=y
  v.z=z
}

const defaults:BuoyancyOptions={}

/** Water force for one sphere cut by a locally horizontal free surface.
 * No gravity on the body, solver state, stepping, or GPU access. Reuse
 * a previous result as out to avoid allocations in the physics loop. */
export function sphereBuoyancy(sphere:BuoyancySphere,water:BuoyancyWater,
  options:BuoyancyOptions=defaults,out?:BuoyancySample):BuoyancySample{
  const {radius:r,center,velocity,angularVelocity:omega}=sphere
  const {density=1000,gravity=9.81,dragCoefficient=.47,dt,effectiveMass}=options
  const flow=water.velocity
  if(!Number.isFinite(r)||r<=0||!finite(center)||!finite(velocity)||(omega&&!finite(omega))
    ||!Number.isFinite(water.height)||(flow&&!finite(flow)))throw RangeError('Invalid buoyancy sphere or water')
  if(!Number.isFinite(density)||density<=0||!Number.isFinite(gravity)||gravity<0
    ||!Number.isFinite(dragCoefficient)||dragCoefficient<0)throw RangeError('Invalid fluid parameters')
  let inverseRate=0
  if(dt!==undefined||effectiveMass!==undefined){
    if(dt===undefined||effectiveMass===undefined||!Number.isFinite(dt)||dt<0
      ||!Number.isFinite(effectiveMass)||effectiveMass<=0)throw RangeError('Expected dt and effective mass together')
    inverseRate=dt/effectiveMass
  }

  // h/r = a in [0,2]. Integrate pi*(r²-y²) and its first moment
  // from -r to h-r. Cancel h² in the centroid to stay finite at h=0.
  const a=Math.max(0,Math.min(2,1+(water.height-center.y)/r))
  const fraction=.25*a*a*(3-a)
  const volume=4*Math.PI/3*r*r*r*fraction
  const offset=-.75*r*(2-a)*(2-a)/(3-a)
  const lift=density*gravity*volume

  // v(point) = v(center) + omega × (0,offset,0). Drag opposes the
  // relative velocity. A volume-weighted disk is a smooth area proxy.
  const vx=(flow?.x??0)-velocity.x+(omega?.z??0)*offset
  const vy=(flow?.y??0)-velocity.y
  const vz=(flow?.z??0)-velocity.z-(omega?.x??0)*offset
  const k=.5*density*dragCoefficient*Math.PI*r*r*fraction
  const rate=k*Math.hypot(vx,vy,vz)
  // Exact average of the isolated quadratic drag force over dt with
  // frozen area and fluid velocity. The impulse cannot reverse the
  // relative velocity of a free point mass with this effective mass.
  const gain=rate>0?1/(1/rate+inverseRate):0
  const dx=gain*vx,dy=gain*vy,dz=gain*vz
  const y=center.y+offset
  if(!Number.isFinite(lift)||!Number.isFinite(dx)||!Number.isFinite(dy+lift)
    ||!Number.isFinite(dz)||!Number.isFinite(y))throw RangeError('Buoyancy result out of range')

  const result=out??{volume:0,fraction:0,lift:0,point:{x:0,y:0,z:0},force:{x:0,y:0,z:0},drag:{x:0,y:0,z:0}}
  result.volume=volume
  result.fraction=fraction
  result.lift=lift
  set(result.point,center.x,y,center.z)
  set(result.force,dx,dy+lift,dz)
  set(result.drag,dx,dy,dz)
  return result
}

/** Add a point force and r × F about the body's center of mass.
 * Zero the caller-owned sum once per body at the start of each step. */
export function accumulateBuoyancy(sum:BuoyancySum,sample:BuoyancySample,centerOfMass:BuoyancyVector):BuoyancySum{
  const {force,point}=sample
  const x=point.x-centerOfMass.x,y=point.y-centerOfMass.y,z=point.z-centerOfMass.z
  sum.force.x+=force.x
  sum.force.y+=force.y
  sum.force.z+=force.z
  sum.torque.x+=y*force.z-z*force.y
  sum.torque.y+=z*force.x-x*force.z
  sum.torque.z+=x*force.y-y*force.x
  return sum
}
