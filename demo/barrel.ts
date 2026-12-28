import { BREAKER_PERIOD } from '../src/breaker-profile'

const tau=2*Math.PI
const smooth=(a:number,b:number,x:number)=>{
  const t=Math.max(0,Math.min(1,(x-a)/(b-a)))
  return t*t*(3-2*t)
}

/** Cross under the throwing lip while it is still high. Accelerate
 * through the opening ahead of the breaking section, then pull back
 * for the run-up. Follow a smooth mean crest to avoid camera vibration. */
export function barrelCamera(t:number){
  const a=tau*t/BREAKER_PERIOD
  const reach=Math.sin(a)
  const x=4.4+10.6*reach
  const localT=t-.065*x
  const cycle=localT-BREAKER_PERIOD*Math.round(localT/BREAKER_PERIOD)
  const enter=smooth(-1.36,-.57,cycle)
  const leave=smooth(-.16,.25,cycle)
  const inside=enter*(1-leave)
  const track=1-smooth(.49,.92,Math.abs(cycle))
  const z=-.28+1.5*cycle
  const eyeZ=7.2+(z+.92-7.2)*track+1.7*(1-inside)*track
  const y=2.34-1.62*enter*(1-smooth(.1,.51,cycle))+.17*reach
  return {x,y,z:eyeZ,aimX:x-6,aimY:.75+.18*inside,aimZ:(z+.96)*track}
}
