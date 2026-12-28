/** Solid foundations from the harbour wall down to the ends of the square.
 * Arcades project over raised pavement. Leave that pavement permeable. */
export const townFootprints:readonly {minX:number,maxX:number,minZ:number,maxZ:number}[]=
  [[5.3,16,-20.05,-17.95],[6.16,16,-17.95,-11.5],[6.16,16,-6.5,2],
    [9.36,16,8,17.5],[6.16,16,17.5,24]].flatMap(([x,end,minZ,maxZ])=>[
      {minX:x,maxX:end,minZ,maxZ},{minX:-end,maxX:-x,minZ,maxZ},
    ])
