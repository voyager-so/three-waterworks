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

/** Unwrapped clock so a mesh can follow one wave from birth to death. */
export function breakerClock(x:number,t:number) {
  return .56+(t-.065*x-.14*Math.sin(.43*x)-.052*Math.sin(1.4*x))/BREAKER_PERIOD
}

export function profileAtPhase(x:number,phase:number):BreakerProfile {
  const edge=1-smooth(20,BREAKER_EXTENT,Math.abs(x))
  const arch=1-.25*smooth(6,23,Math.abs(x))+.067*Math.sin(1.2*x)+.03*Math.sin(2.75*x)
  const growth=smooth(0,.24,phase)*(.48+.52*smooth(.22,.54,phase))
  const decay=(1-.86*smooth(.60,.82,phase))*(1-smooth(.86,.99,phase))
  return {
    phase,
    z:-7+12*phase+.14*Math.sin(.87*x),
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
  const seam=Math.sin(3.7*x+.31*Math.sin(1.9*x))
  return smooth(-1.15,1.18,Math.sin(5.1*x+seam)+.52*Math.sin(9.3*x-.84))
}

function strikeAt(x:number,fold:number){
  return .663-.021*fold+.004*Math.sin(x*2.77+.7)
}

export function strikePhase(x:number){
  return strikeAt(x,tongue(x))
}

/** Position formula shared by the mesh column, wind ribbons and roller. */
export function lipFromProfile({height:h,curl,phase,z}:BreakerProfile,x:number) {
  const fold=phase>.52&&phase<.68?tongue(x):0
  const strike=strikeAt(x,fold)
  const plunge=smooth(.545,strike,phase)
  const throwRatio=.08+curl*(.46+.19*plunge)
  const level=.87-.034*curl-.764*plunge*curl
  // After contact the spent tongue advances as a low toe. Simply
  // reversing the curl would lift it back into the air and reopen the tube.
  const roll=smooth(.64,.70,phase)
  const toe=.50*h+.37*Math.min(1,h*3)
  const reach=h*throwRatio*(1-roll)+toe*roll
  const land=smooth(strike-.012,strike,phase)
  const elevation=h*(level*(1-land)+.092*land)
  if(phase<=.52||phase>=.68)return {z:z+reach,y:elevation,phase,curl,height:h}
  const rib=smooth(.52,.605,phase)*(1-smooth(.646,.68,phase))*Math.min(1,h)
  // Phase-local strain opens narrow lips between slower, broader drapes.
  // The field travels along the crest but retraces exactly on rewind.
  const age=(phase-.54)*BREAKER_PERIOD
  const warp=x-.15*age+.038*Math.sin(5.4*x-2.8*age)+.012*Math.sin(11*x+.6)
  const lace=Math.sin(12.3*warp)+.53*Math.sin(21.2*warp-3.6*age+.73)
  const finger=smooth(-.35,1.48,lace)
  const stretch=smooth(.528,.598,phase)*(1-smooth(strike-.043,strike,phase))
  const web=stretch*Math.min(1,h*.6)
  const throwZ=rib*(.081*(fold-.25)+.041*Math.sin(2.77*x))+
    web*(.018*lace+.019*Math.sin(17.6*x+3.2*age))
  return {z:z+reach+throwZ,y:elevation-web*(.175*finger-.052+.026*Math.sin(29*x-5*age)),phase,curl,height:h}
}

export function breakerLip(x:number,t:number){
  return lipFromProfile(breakerProfile(x,t),x)
}
