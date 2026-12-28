// At study construction the viewer has already sized the canvas. High
// renders at native resolution or above, other tiers cap the ratio below 1.
// Follow the viewer's structural reset policy during automatic downshifts.
export function fullResolution(reflections:boolean,canvas=globalThis.document?.querySelector('canvas')){
  return reflections&&(!canvas||canvas.width>=canvas.clientWidth)
}
