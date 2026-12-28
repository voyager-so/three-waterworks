import type { Ray, Vector3 } from 'three/webgpu'

/** March from the eye to the first visible above-to-below swell crossing.
 * Only used on a tap. Ignore GPU-only wake detail to avoid a readback.
 */
export function pickSurface(ray:Ray, elevation:(x:number,z:number)=>number, hit:Vector3){
  const gap=(distance:number)=>{
    ray.at(distance,hit)
    return hit.y-elevation(hit.x,hit.z)
  }
  if(gap(0)<=0)return false
  // Orbit radius <= 45 m, interactive patch has a half diagonal of 45.3 m.
  for(let end=.125;end<=96;end+=.125){
    if(gap(end)>0)continue
    let lo=end-.125, hi=end
    for(let i=0;i<9;i++){
      const mid=(lo+hi)/2
      if(gap(mid)>0)lo=mid
      else hi=mid
    }
    ray.at(hi,hit)
    return Math.max(Math.abs(hit.x),Math.abs(hit.z))<=32
  }
  return false
}
