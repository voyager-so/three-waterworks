export interface OceanGridOptions {
  /** Whole cells per metre in the dense region, 1–12. Coastal default 4, spectral default 8. */
  meshDensity?:number
  /** Fraction of drawing buffer width and height for enabled mirrors, 0.125–1. Default 0.5. */
  reflectionScale?:number
}

/** Integer cell counts keep the origin and both dense-region boundaries on the lattice. */
export function checkOceanGrid(meshDensity:number,reflectionScale:number){
  if(!Number.isInteger(meshDensity)||meshDensity<1||meshDensity>12)
    throw RangeError('Expected meshDensity between 1 and 12 whole cells per metre')
  if(!Number.isFinite(reflectionScale)||reflectionScale<.125||reflectionScale>1)
    throw RangeError('Expected reflectionScale between 0.125 and 1')
}
