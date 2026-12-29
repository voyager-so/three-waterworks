import { BREAKER_PERIOD, breakerClock } from './breaker-profile.js'

function smooth(x:number) {
  const a=Math.max(0,Math.min(1,x))
  return a*a*(3-2*a)
}

/**
 * Position, in metres toward +Z, of the shallow bore after the breaker
 * collapses. The envelope straddles the cycle seam so advancing water
 * remains continuous as the next swell forms offshore. Used by both the
 * wet sand shader inputs and the thin foamy water sheet.
 */
export function swashFront(x:number,t:number) {
  return swashColumn(x)(t)
}

// Sand and swash evaluate several times along the same fixed column.
export function swashColumn(x:number){
  const start=breakerClock(x,0)-.835
  const reach=6.47+.19*Math.sin(x*.88)+.091*Math.cos(x*3.2)
  return (t:number)=>{
    const c=start+t/BREAKER_PERIOD
    const p=c-Math.floor(c)
    const run=smooth(p/.31)*(1-smooth((p-.31)/.44))
    return 3.15+run*reach
  }
}
