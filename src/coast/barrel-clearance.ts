// A conservative eight-neighbour distance to dry land and steep banks.
// Compute once from the same clamped bed as the solver. Diagonal steps
// cost one cell so even a diagonal throw retains the full clearance.
export function barrelClearance(state:ArrayLike<number>,size:number,dx:number){
  const distance=new Float32Array(size*size)
  const bed=(i:number)=>state[4*i+3]
  for(let z=1;z<size-1;z++)for(let x=1;x<size-1;x++){
    const i=z*size+x
    const slope=Math.hypot(bed(i+1)-bed(i-1),bed(i+size)-bed(i-size))/(2*dx)
    if(bed(i)<-.08&&slope<1.06)
      distance[i]=1+Math.min(distance[i-1],distance[i-size-1],distance[i-size],distance[i-size+1])
  }
  for(let z=size-2;z>0;z--)for(let x=size-2;x>0;x--){
    const i=z*size+x
    distance[i]=Math.min(distance[i],1+Math.min(distance[i+1],distance[i+size-1],distance[i+size],distance[i+size+1]))
  }
  for(let i=0;i<distance.length;i++){
    const t=Math.min(1,Math.max(0,(distance[i]*dx-.38)/1.18))
    distance[i]=t*t*(3-2*t)
  }
  return distance
}
