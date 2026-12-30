import type {Vector3} from 'three/webgpu'

// Keep the camera and final lighting pass independent of the three
// terrain builders. Every viewer imports these coordinates.
export const coveSun=[-.37,.115,-.92] as const
export const riverCenter=(z:number)=>3.9*Math.sin(.14*z+.45)

// A low sun projects the arch roof far down the beach. Follow its
// shadow, retaining the foreshore at the upstream end of the map.
export function shadowOriginZ(sun:Vector3){
  return Math.min(-6,-26+Math.max(0,-sun.z/sun.y-4)*5)
}
