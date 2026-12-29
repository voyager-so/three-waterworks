import type { Plant } from './plants'
import type { BufferGeometry } from 'three/webgpu'

/**
 * Bound the height of every land triangle over the orbit controls' 45m radius.
 * Expand the obstacles with a sloping approach, so the camera can pass trees
 * and ridges without a raycast or abrupt jumps as the user rotates.
 */
export function clearanceMap(land:BufferGeometry,slope=.94,extent=48,plants:Plant[]=[]) {
  const n=extent*2+1
  const grid=new Float32Array(n*n)
  const p=land.getAttribute('position')
  for(let i=0;i<p.count;i+=3) {
    const y=Math.max(p.getY(i),p.getY(i+1),p.getY(i+2))
    if(y<0) continue
    // Include all four bilinear sample positions, even on triangle edges.
    const left=Math.floor(Math.min(p.getX(i),p.getX(i+1),p.getX(i+2)))+extent
    const right=Math.ceil(Math.max(p.getX(i),p.getX(i+1),p.getX(i+2)))+extent
    const top=Math.floor(Math.min(p.getZ(i),p.getZ(i+1),p.getZ(i+2)))+extent
    const bottom=Math.ceil(Math.max(p.getZ(i),p.getZ(i+1),p.getZ(i+2)))+extent
    for(let z=Math.max(0,top);z<=Math.min(n-1,bottom);z++) {
      for(let x=Math.max(0,left);x<=Math.min(n-1,right);x++) {
        const j=z*n+x
        grid[j]=Math.max(grid[j],y+.5)
      }
    }
  }
  for(const {root,height,width=1,kind} of plants){
    const r=height*width*(kind==='fir'?.26:kind==='island'?.72:.47)
    for(let j=Math.max(0,Math.floor(root.z-r)+extent);j<=Math.min(n-1,Math.ceil(root.z+r)+extent);j++)
      for(let i=Math.max(0,Math.floor(root.x-r)+extent);i<=Math.min(n-1,Math.ceil(root.x+r)+extent);i++)
        grid[j*n+i]=Math.max(grid[j*n+i],root.y+height+.5)
  }
  // Maximum of Manhattan cones, one at each grid point.
  function sweep(base:number,stride:number) {
    for(let i=1;i<n;i++){
      const j=base+i*stride
      grid[j]=Math.max(grid[j],grid[j-stride]-slope)
    }
    for(let i=n-2;i>=0;i--){
      const j=base+i*stride
      grid[j]=Math.max(grid[j],grid[j+stride]-slope)
    }
  }
  for(let i=0;i<n;i++) sweep(i*n,1)
  for(let i=0;i<n;i++) sweep(i,n)
  return (x:number,z:number) => {
    if(Math.max(Math.abs(x),Math.abs(z))>=extent) return 0
    const i=Math.floor(x), j=Math.floor(z)
    const u=x-i,v=z-j,a=(j+extent)*n+i+extent
    return (grid[a]*(1-u)+grid[a+1]*u)*(1-v)+(grid[a+n]*(1-u)+grid[a+n+1]*u)*v
  }
}
