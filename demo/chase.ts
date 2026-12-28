type Point = { x:number, y:number, z:number }

/**
 * Resolve the driver's trailing camera along the desired azimuth. Sample
 * the sight line beyond the launch, omitting its mast and sea-level clamp.
 * Raise the line over obstructions, then draw the eye down that same line
 * to avoid excessive altitude. No discrete switch of shoulder or distance,
 * no previous-frame dependency when pausing, seeking or changing views.
 */
export function resolveChase(
  cameraFloor:(x:number,z:number,sightLine?:boolean)=>number, desired:Point, target:Point,
):Point {
  const dx=desired.x-target.x,dz=desired.z-target.z
  const distance=Math.hypot(dx,dz)
  const near=3.9
  if(distance<=near)return {...desired,y:Math.max(desired.y,cameraFloor(desired.x,desired.z)+.15)}

  const rise=desired.y-target.y
  let extra=0
  // 40 equal intervals over a typical 4.26 m segment. Clearance map
  // slope is <= sqrt(2)*.94 so .15 m covers between-sample peaks.
  for(let i=0;i<=40;i++){
    const f=1-(1-2.5/distance)*(i/40)
    const h=cameraFloor(target.x+dx*f,target.z+dz*f,true)
    // Cap magnification in the near buoy band. Its 1.6 m clearance cone
    // already includes .44 m above the tip of the lamp guard.
    extra=Math.max(extra,(h+.15-target.y)/Math.max(f,3.2/distance)-rise)
  }
  const scale=1-(1-near/distance)*extra/(extra+3.5)
  const x=target.x+dx*scale,z=target.z+dz*scale
  const y=Math.max(target.y+(rise+extra)*scale,cameraFloor(x,z)+.15)
  return {x,y,z}
}
