import type {HelmPose} from '../../src/helm'

export const courses={
  // Start and full steering radii leave room for yaw inertia and leeway.
  rescue:[190,240],
  race:[84,94],
  sail:[62,68],
  night:[19,22],
}
export type Course=keyof typeof courses
export type Destination=Course|'coast'

export function destination(id:string,mode:string|null):Destination|undefined{
  if(mode==='explore'&&(id==='coast'||Object.hasOwn(courses,id)))return id as Destination
}

const clamp=(x:number)=>Math.min(1,Math.max(0,x))
export function homeward(id:Course,p:HelmPose,rudder:number){
  const [inner,outer]=courses[id]
  const r=Math.hypot(p.x,p.z)
  if(r<=inner)return rudder
  const ahead=id==='night'&&p.speed<0?-1:1
  const u=Math.sin(p.heading)*ahead,v=Math.cos(p.heading)*ahead
  const out=(p.x*u+p.z*v)/r
  const cross=(p.z*u-p.x*v)/r
  // When headed straight out, continue an existing turn or let the
  // driver pick a side. Hand back the wheel as the bow swings in.
  const side=Math.sign(Math.abs(cross)>.025?cross:p.yawRate||rudder)||1
  const t=clamp((r-inner)/(outer-inner))*clamp((out+.72)/.6)
  return rudder+(side-rudder)*t*t*(3-2*t)
}

// Ease the auxiliary as the sloop turns. In a strong gust the keel can
// keep sliding outward well after the bow has come about.
export function auxiliary(p:HelmPose,throttle:number){
  const radius=Math.hypot(p.x,p.z)
  if(radius<=courses.sail[1]||p.x*p.vx+p.z*p.vz<=0)return throttle
  return Math.min(throttle,Math.max(-1,1-(radius-courses.sail[1])/2.5))
}
