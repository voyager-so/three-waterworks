/** Solid foundations from the harbour wall down to the ends of the square.
 * Arcades project over raised pavement. Leave that pavement permeable. */
export const townFootprints:readonly {minX:number,maxX:number,minZ:number,maxZ:number}[]=
  [[5.3,16,-20.05,-17.95],[6.16,16,-17.95,-11.5],[6.16,16,-6.5,2],
    [9.36,16,8,17.5],[6.16,16,17.5,24]].flatMap(([x,end,minZ,maxZ])=>[
      {minX:x,maxX:end,minZ,maxZ},{minX:-end,maxX:-x,minZ,maxZ},
    ])

// Smooth hydraulic envelope of the market steps and mooring posts.
// Dimensions are shared by the depth field, cargo contacts and masonry.
export const plinths=[
  [-2.7,-15.1,1.7,.89,1.04],[2.16,-13.9,1.54,.82,.74],
  [.38,-9.6,2.17,.73,.62],[-3.07,-6.3,1.18,1.14,1.42],
  [2.31,-5.1,1.18,.95,1.18],[-1.18,-2.9,2.08,.81,.65],
  [1.37,.33,1.68,.93,.85],[-3.32,1.08,1.7,.86,.78],
  [-1.78,4.54,1.35,.97,1.13],[2.45,5.71,.81,1.1,.97],
  [3.19,-9.26,.57,.58,1.1],[4.34,-9.26,.57,.58,1.1],
  [.09,8.11,1.54,.84,.54],
].map(([x,z,w,d,h])=>({x,z,w,d,h}))

export function marketHeight(x:number,z:number){
  let rise=0
  for(const b of plinths){
    const u=x-b.x,v=z-b.z+.31*u*Math.sin(b.z)
    const r=(u/b.w)**2+(.78*v/b.d)**2
    if(r>=1)continue
    rise=Math.max(rise,.46*b.h*(1-r)**2)
    if(b.h>1&&Math.abs(b.x)>2.6&&u*u+v*v<.046)return 1.84
  }
  return rise
}
