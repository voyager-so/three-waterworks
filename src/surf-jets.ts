import { BREAKER_EXTENT, breakerClock, lipFromProfile, profileAtPhase, strikePhase } from './breaker-profile.js'

/** A jet is a patch of overturned water, not an individual particle.
 * Light spray and dense foam share its release point, clock and impulse.
 * Stratify the positions but vary the delay, direction and energy within
 * each strip. A few delayed jets break up the back of the impact line. */
export function strikeJets(){
  let seed=47893
  const rand=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
  const count=640
  return Array.from({length:count},(_,i)=>{
    const x=((i+rand())/count*2-1)*(BREAKER_EXTENT-1)
    const release=strikePhase(x)+.037*rand()**2
    const tip=lipFromProfile(profileAtPhase(x,release),x)
    const offset=breakerClock(x,0)-release
    // Redirect a fraction of the plunge speed sqrt(2gh) into a fan.
    // Steeper launches have less range than the low forward jets.
    const power=Math.min(1,tip.height*.64)
    const speed=Math.sqrt(19.62*tip.height)*(.37+.45*rand())*power
    const elevation=.42+.93*rand()
    const azimuth=(rand()-.45)*1.68
    const vx=speed*Math.cos(elevation)*Math.sin(azimuth)
    const vy=speed*Math.sin(elevation)
    const vz=speed*Math.cos(elevation)*Math.cos(azimuth)
    return {x,y:tip.y,z:tip.z,offset,vx,vy,vz,power,height:tip.height}
  })
}
