import type {Rock} from '../../src/interaction'

export interface Shore {
  bed(x:number,z:number):number
  sand(x:number,z:number):number
  rocks:readonly Rock[]
}

// Probe a boot-width beyond the centre. The extra margin covers both
// the 1/7 m terrain triangles and the longest running step at 60 Hz.
export function walkable({bed,sand,rocks}:Shore,x:number,z:number){
  const level=sand(x,z)
  if(Math.abs(x)>18||z>18||z<1||level<-.45||level>1.65)return false
  for(const r of rocks)if((x-r.x)**2+(z-r.z)**2<(r.radius+.24)**2)return false
  const y=bed(x,z)
  if(y-level>.1)return false
  for(const [dx,dz] of [[.26,0],[-.26,0],[0,.26],[0,-.26]]){
    if(Math.abs(bed(x+dx,z+dz)-y)>.15)return false
  }
  return true
}

export function createWalker(shore:Shore,splash:(x:number,z:number,power:number)=>void){
  const pose={x:3,z:12,heading:Math.PI+.48,pitch:-.22}
  let vx=0,vz=0,stride=0,side=1
  function tick(forward:number,left:number,run:boolean){
    const {x,z,heading}=pose
    const u=Math.sin(heading),v=Math.cos(heading)
    const depth=Math.max(0,-shore.bed(x,z))
    const speed=(run?4.35:1.83)/(1+depth*4)/Math.max(1,Math.hypot(forward,left))
    vx+=((forward*u+left*v)*speed-vx)*.22
    vz+=((forward*v-left*u)*speed-vz)*.22
    // Resolve axes independently to slide along a rock or the depth contour.
    if(Math.abs(vx)>.001&&walkable(shore,x+vx/60,z))pose.x+=vx/60
    else vx=0
    if(Math.abs(vz)>.001&&walkable(shore,pose.x,z+vz/60))pose.z+=vz/60
    else vz=0
    stride+=Math.hypot(pose.x-x,pose.z-z)
    if(stride>(run?.95:.64)){
      stride=0
      side=-side
      if(shore.bed(pose.x,pose.z)<.08)splash(pose.x+side*.13*v,pose.z-side*.13*u,run?1.25:.8)
    }
  }
  return {pose,tick}
}
