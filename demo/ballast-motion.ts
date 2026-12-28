import { Euler, Vector3 } from 'three/webgpu'

export const ballastDomain={min:[-4,.5,-1.1],max:[4,3.5,1.1]} as const
export const ballastFill=[{min:ballastDomain.min,max:[4,1.7,1.1] as const}]

// For a rectangular basin of width L and water depth h the first mode
// is sqrt(g*k*tanh(k*h)), k=pi/L. The roll drives just below resonance.
const k=Math.PI/8
export const lowestMode=Math.sqrt(9.81*k*Math.tanh(k*1.2))
const g=new Vector3(0,-9.81,0)
const moon=new Vector3(.24,.90,-.3).normalize()

export function createShipFrame(){
  const rotation=new Euler(0,0,0,'XYZ')
  const gravity=g.clone(),sun=moon.clone()
  const frame={gravity,sun,roll:0,pitch:0,energy:0}
  return {
    frame,
    tick(t:number,dt:number,amplitude:number){
      // Ease control changes. A frequency offset creates a mild beating
      // motion rather than a symmetric loop in one fixed roll plane.
      frame.energy+=(amplitude-frame.energy)*(-Math.expm1(-1.4*dt))
      const a=frame.energy
      frame.roll=a*(.167*Math.sin(t*lowestMode*.86)+.036*Math.sin(t*.68))
      frame.pitch=a*(.06*Math.sin(t*.91)+.019*Math.sin(t*2.07))
      // Map world vectors into the deck frame with inverse rotation order.
      rotation.set(-frame.pitch,0,-frame.roll,'ZYX')
      gravity.copy(g).applyEuler(rotation)
      sun.copy(moon).applyEuler(rotation)
      return frame
    },
  }
}
