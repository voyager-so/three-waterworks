import { BREAKER_PERIOD } from '../src/breaker-profile'

const tau=2*Math.PI
const smooth=(a:number,b:number,x:number)=>{
  const t=Math.max(0,Math.min(1,(x-a)/(b-a)))
  return t*t*(3-2*t)
}

/** Cross under the throwing lip while it is still high. Accelerate
 * through the opening ahead of the breaking section, then pull back
 * for the run-up. Follow a smooth mean crest to avoid camera vibration. */
export function barrelCamera(t:number,mode='barrel'){
  const a=tau*t/BREAKER_PERIOD
  const reach=Math.sin(a)
  if(mode==='low')return {x:-2.44,y:.68+.19*reach,z:4.71,aimX:1.34,aimY:1.04,aimZ:.41}
  if(mode==='follow'){
    // Track the peeling contact, looking back along the falling curtain.
    // A little lead leaves room for the upwind plume above the strike.
    const track=11.6*Math.sin(a-.56)
    return {x:track+5.3,y:1.26+.15*reach,z:3.98+.32*reach,aimX:track+.39,aimY:1.12,aimZ:.43}
  }
  const x=-1.5+14*reach
  const localT=t-.065*x
  const cycle=localT-BREAKER_PERIOD*Math.round(localT/BREAKER_PERIOD)
  const enter=smooth(-1.36,-.57,cycle)
  const leave=smooth(.095,.345,cycle)
  const inside=enter*(1-leave)
  const track=1-smooth(.54,1.07,Math.abs(cycle))
  const z=-.28+1.5*cycle
  const eyeZ=7.2+(z+.99-7.2)*track+1.7*(1-inside)*track
  const y=2.34-1.60*enter*(1-smooth(.49,.96,cycle))+.08*reach
  return {x,y,z:eyeZ,aimX:x+5,aimY:.7+.16*inside,aimZ:(z+.72)*track}
}
