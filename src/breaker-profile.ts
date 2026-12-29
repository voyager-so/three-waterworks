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
  return smooth(-.92,.92,.83*patch+.79*seam+.41*crestBand(4.1*x))
}

function strikeAt(x:number,fold:number){
  return .661-.017*fold+.004*crestBand(1.91*x-.4)
}

export function strikePhase(x:number){
  return strikeAt(x,tongue(x))
}

/** Position formula shared by the mesh column, wind ribbons and roller. */
export function lipFromProfile({height:h,curl,phase,z}:BreakerProfile,x:number) {
  const fold=phase>.52&&phase<.68?tongue(x):0
  const strike=strikeAt(x,fold)
  const plunge=smooth(.545+.012*crestBand(.64*x),strike,phase)
  const throwRatio=.08+curl*(.572+.176*plunge)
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
  const web=stretch*Math.min(1,h*.6)*(.64+.56*crestBand(1.13*x+.41*age))
  const throwZ=rib*(.081*(fold-.25)+.041*Math.sin(2.77*x))+
    web*(.018*lace+.019*Math.sin(17.6*x+3.2*age))
  return {z:z+reach+throwZ,y:elevation-web*(.127*finger**2-.029+.029*Math.sin(29*x-5*age)),phase,curl,height:h}
}

export function breakerLip(x:number,t:number){
  return lipFromProfile(breakerProfile(x,t),x)
}
