/** World coordinates in meters. x runs alongshore, +z points at the beach. */
export const BREAKER_PERIOD = 8
export const BREAKER_EXTENT = 26

export interface BreakerProfile {
  /** 0..1 within the local cycle. Contact varies along the crest. */
  phase:number
  /** Position of the crest before horizontal throw. */
  z:number
  /** Height of the crest above mean sea level. */
  height:number
  /** 0..1 development of the barrel. */
  curl:number
}

function smooth(a:number,b:number,x:number) {
  const v=Math.min(1,Math.max(0,(x-a)/(b-a)))
  return v*v*(3-2*v)
}

// Smooth seeded samples along the front. Different bands share no
// repeat distance within the channel. The release tables use the same
// field as the hull of the wave so scrubbing still matches the drops.
export function crestBand(u:number){
  const i=Math.floor(u),a=smooth(0,1,u-i)
  const value=(k:number)=>{
    const bits=Math.imul(k^0x27558f15,0x7feb352d)
    return Math.imul(bits^(bits>>>16),0x846ca68b)/2147483648
  }
  return value(i)*(1-a)+value(i+1)*a
}

/** Unwrapped clock so a mesh can follow one wave from birth to death. */
export function breakerClock(x:number,t:number) {
  return .56+(t-.065*x-.085*Math.sin(.36*x)-.028*Math.sin(1.04*x)-.043*(crestBand(x*.47)-crestBand(0)))/BREAKER_PERIOD
}

export function profileAtPhase(x:number,phase:number):BreakerProfile {
  const edge=1-smooth(20,BREAKER_EXTENT,Math.abs(x))
  const arch=1-.33*smooth(2,24,Math.abs(x))+.008*crestBand(.28*x+4.3)
  const growth=smooth(0,.24,phase)*(.48+.52*smooth(.22,.54,phase))
  const decay=(1-.86*smooth(.60,.82,phase))*(1-smooth(.86,.99,phase))
  return {
    phase,
    z:-7+12*phase+.036*crestBand(.21*x+.54),
    height:2.25*growth*decay*arch*edge,
    curl:smooth(.37,.56,phase)*(1-smooth(.66,.78,phase)),
  }
}

export function breakerProfile(x:number,t:number) {
  const c=breakerClock(x,t)
  return profileAtPhase(x,c-Math.floor(c))
}

/** Denser folds travel farther down the face before their neighbors.
 * Keep this field in wave coordinates so particle births can be tabulated
 * once and remain aligned with a strip on pause, seek and replay. */
function tongue(x:number){
  const patch=crestBand(.76*x+2.1)
  const seam=crestBand(2.14*x+.28*patch)
  return smooth(-.92,.92,1.11*patch+.36*seam+.10*crestBand(4.1*x))
}

function strikeAt(x:number,fold:number){
  return .660-.015*fold+.0018*crestBand(1.91*x-.4)+.0017*crestBand(5.17*x-.56)
}

export function strikePhase(x:number){
  return strikeAt(x,tongue(x))
}

// Follow the thrown material rather than a fixed noise band. Thick patches
// pull out broad lobes. The necks between them retreat as the sheet drains.
function lobe(x:number,phase:number){
  const age=(phase-.54)*BREAKER_PERIOD
  const across=x-.28*age+.09*Math.sin(2.7*x-2.4*age)
  const swell=crestBand(1.38*across+.25*age)
  const rim=crestBand(3.15*across+.27*swell)
  return .61*swell+.31*rim+.08*crestBand(5.1*across-1.2*age)
}

/** Diameter of the rounded turn in the vertical section, in metres. */
export function lipWidth({height,phase}:BreakerProfile,x:number,patch?:number){
  const fold=smooth(.37,.56,phase)*(1-smooth(.667,.714,phase))
  if(!fold)return height*.05
  const bulge=Math.tanh(2.8*(patch??lobe(x,phase)))
  const drain=smooth(.515,.568,phase)*(1-smooth(.60,.64,phase))
  return height*(.05+fold*(.022-.05+.0059*bulge-.0056*drain*(1-bulge)))
}

/** Position formula shared by the mesh column, drop sources and roller. */
export function lipFromProfile(s:BreakerProfile,x:number) {
  const fold=tongue(x)
  return tipAt(s,x,fold,strikeAt(x,fold),.534+.013*crestBand(.64*x))
}

// The mesh returns to the same alongshore samples on every draw. Only
// the moving lobe needs re-evaluation for both diameter and position.
export function lipColumn(x:number){
  const fold=tongue(x),strike=strikeAt(x,fold)
  const start=.534+.013*crestBand(.64*x)
  return (s:BreakerProfile)=>{
    const patch=s.phase>.37&&s.phase<.714?lobe(x,s.phase):0
    return {strike,tip:tipAt(s,x,fold,strike,start,patch),width:lipWidth(s,x,patch)}
  }
}

function tipAt({height:h,curl,phase,z}:BreakerProfile,x:number,fold:number,strike:number,start:number,band?:number){
  const u=Math.max(0,Math.min(1,(phase-start)/(strike-start)))
  // Retain vertical speed right up to touchdown. A smoothstep to rest
  // would brake the jet in mid-air and leave it hanging above the pool.
  const plunge=u*u
  const level=.87-.034*curl
  const roll=smooth(.64,.70,phase)
  const toe=.50*h+.37*Math.min(1,h*3)
  const reach=h*(.08+curl*(.572+.176*smooth(0,1,u)))*(1-roll)+toe*roll
  const envelope=smooth(.46,.565,phase)*(1-smooth(strike-.036,strike,phase))*Math.min(1,h)
  if(!envelope)return {z:z+reach,y:h*level*(1-plunge),phase,curl,height:h}
  const age=(phase-.54)*BREAKER_PERIOD
  const crest=crestBand(.43*x-.58*age)
  const patch=band??lobe(x,phase)
  // Drain the gaps over several columns. The thinnest parts can
  // stretch across the notch before they pull back into the bead.
  const flap=crestBand(4.32*x-1.67*age+.21*patch)
  const gap=1-smooth(-.68,.09,patch+.17*flap)
  const web=smooth(-.53,.55,crestBand(1.93*x-.89*age))
  const snap=smooth(.54,.595,phase)*envelope
  const neck=crestBand(5.84*x-1.72*age+.18*flap)
  const throwZ=envelope*(.127*crest+.084*(fold-.5))+.068*snap*(patch+.34*flap)
  const drop=snap*(.067*Math.tanh(2.1*patch)+.037*crest+.022*flap-gap*(.073-.064*web)+.014*neck)
  return {z:z+reach+throwZ,y:h*level*(1-plunge)-drop,phase,curl,height:h}
}

export function breakerLip(x:number,t:number){
  return lipFromProfile(breakerProfile(x,t),x)
}

/** Instantaneous edge at fixed alongshore x. Velocity is in m/s and
 * thickness in metres. The incoming kinetic energy per unit sheet area
 * (J/m²) uses the last free-flight interval, before the rim submerges. */
export function breakerEdge(x:number,t:number){
  const profile=breakerProfile(x,t)
  const tip=lipFromProfile(profile,x)
  const dt=1/240
  const previous=breakerLip(x,t-dt)
  const strike=strikePhase(x)
  const arrival=profileAtPhase(x,strike)
  const before=lipFromProfile(profileAtPhase(x,strike-dt/BREAKER_PERIOD),x)
  const speed=before.y/dt
  return {
    position:{x,y:tip.y,z:tip.z},
    velocity:{x:0,y:(tip.y-previous.y)/dt,z:(tip.z-previous.z)/dt},
    thickness:lipWidth(profile,x),
    impactEnergy:500*lipWidth(arrival,x)*speed*speed,
    impactTime:t+(strike-tip.phase)*BREAKER_PERIOD,
    impactZ:lipFromProfile(arrival,x).z,
  }
}
