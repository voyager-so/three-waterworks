import { createRiverState } from '../src/river-solver'

export const coveSun=[-.37,.115,-.92] as const

/** A shallow cove with a flood channel and a perched pool beyond a sill.
 * SI units, centred around the origin. Ocean boundary is the negative Z end. */
export const cove={width:192,height:144,dx:.18,upstreamExtension:38,downstreamExtension:0}
const {sin,cos,exp,hypot}=Math
const sq=(x:number)=>x*x
export const tidalChannel=(z:number)=>2.7*sin(.32*z+.6)-.94
export const stacks=[
  [-6.3,-4,1.45,1.73,2.8],[5.3,-4,1.43,1.36,3.4],
  [6.6,-4.25,.94,.9,2.8],[-7.6,-3.7,.88,1.3,1.7],
  // Broken reefs meet the outside of the piers. Keep the middle of
  // the channel clear for the incoming pulse.
  [6.49,-2.96,.76,.83,.75],[7.39,-3.68,.66,.71,.86],
  [5.25,-2.62,.67,.65,.68],[4.42,-3.14,.61,.65,.59],
  [-7.28,-2.43,.77,.79,.64],[-5.3,-2.98,.51,.66,.62],
  [-4.1,1.3,.74,.83,.57],[7,.4,1.08,.64,.55],[4.95,2.74,.44,.62,.37],
]
export function tidalBed(x:number,z:number){
  const channel=tidalChannel(z)
  // Start submerged. The floor ramps towards the intertidal zone.
  const slope=.105*z+.075
  const bars=.082*sin(x*1.46+.5*z)*cos(z*.97)+.04*sin(3.2*x+2.7*z)
  const banks=.094*sq(Math.max(0,Math.abs(x+.7*sin(.5*z))-10.7))
  const runnel=.46*exp(-sq((x-channel)/2.6))
  const basin=.85*exp(-sq((x+2.3)/3.7)-sq((z-6.6)/2.2))
  let h=slope+bars+banks-runnel-basin
  for(const [px,pz,rx,rz,rise] of stacks){
    const r=hypot((x-px)/rx,(z-pz)/rz)
    if(r<1.4)h+=rise*Math.min(1,sq(1.4-r))
  }
  return h
}

export function incoming(t:number,amplitude=1){
  // Short crests followed by a long drawdown. A vanishing control
  // leaves the open end at rest, so radiated waves can escape.
  const phase=2*Math.PI*t/6.8
  const crest=Math.pow(.5+.5*cos(phase),5)
  const stage=amplitude*(.94*crest-.235)
  return {stage,speed:2*(Math.sqrt(9.81*(1.5+stage))-Math.sqrt(9.81*1.5))}
}

export function tidalState(){
  const {width,height,dx}=cove
  const bed=new Float32Array(width*height),stage=new Float32Array(bed.length)
  for(let i=0;i<bed.length;i++){
    const x=(i%width+.5-width/2)*dx,z=(Math.floor(i/width)+.5-height/2)*dx
    bed[i]=tidalBed(x,z)
    // One incoming pulse is already in flight when opening the study.
    stage[i]=.58*exp(-sq((z+6.5+.5*cos(.43*x))/2.16))
  }
  const data=createRiverState(bed,stage)
  for(let i=0;i<bed.length;i++)data[4*i+2]=data[4*i]*2.7*stage[i]
  return data
}
