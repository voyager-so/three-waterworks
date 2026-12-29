import { createRiverState } from '../src/river-solver'

/** A tidal skerry. Common geometry for the finite-volume bed and render mesh.
 * Metres, Y up. The sea enters at negative Z and drains to positive Z. */
export const headland={width:256,height:256,dx:.2,upstreamExtension:0,downstreamExtension:0}
const {sin,cos,hypot,atan2,sqrt,exp}=Math
const sq=(x:number)=>x*x
const ramp=(x:number)=>{x=Math.min(1,Math.max(0,x));return x*x*(3-2*x)}
const depth=3
export const towerX=-2
export const platformRadius=4.84
export function skerryBed(x:number,z:number){
  const r=hypot(x-towerX,z)
  if(r<2.51)return 10
  if(r<platformRadius)return 2.6
  return skerryRock(x,z)
}

// The solver needs a step. The visible ground continues under the masonry.
export function skerryRock(x:number,z:number){
  const u=x-towerX,r=hypot(u,z),theta=atan2(z,u)
  const radius=r+.51*sin(5*theta)+.35*cos(3*theta)+.22*sin(13*theta)
  // Smooth shoulders at the back feed two crossing return currents.
  const shoulder=1.43*exp(-sq((u+.94-.3*z)/3.53)-sq((z-5.8)/5.1))
  const base=3.51*ramp((10.2-radius)/4.45)
  const ridge=(cx:number,cz:number,rx:number,rz:number,h:number)=>
    h*ramp(1.44-hypot((x-cx)/rx,(z-cz)/rz))
  const reef=ridge(-11.4,-2.7,2.84,4.21,4.26)+ridge(8.65,2.4,2.27,4.78,3.67)
             +ridge(12.4,4.3,1.75,2.8,3.65)+ridge(-7.54,9.2,2.76,2.13,3.45)
  const strata=.29*sin(2.9*x-.61*z+.32*sin(1.7*z))+.18*cos(5.4*z+1.29*x)+.09*sin(7.5*x+4.65*z)
  return -depth+Math.max(base+shoulder,reef)+strata*ramp((Math.abs(x)-23)*-1)*ramp((Math.abs(z)-15)*-1)
}

/** Long-wave incoming characteristic. Alternate set waves with short,
 * weaker crests to allow draining and avoid a sustained bore. */
export function stormInlet(t:number,flow:number,sets=false){
  const phase=2*Math.PI*t/5.8
  const group=.79+.21*cos(.5*phase)
  // The third arrival of each group overtops the exposed gallery side.
  const surge=sets?.91*Math.pow(.5-.5*cos(.25*phase),12):0
  const stage=flow*((1.58*group+surge)*Math.pow(.5+.5*cos(phase),7)-.275)
  return {stage,speed:2*(sqrt(9.81*(depth+stage))-sqrt(9.81*depth))}
}

export function stormState(flow=1,sets=false){
  const {width,height,dx}=headland
  const bed=new Float32Array(width*height),level=new Float32Array(bed.length)
  for(let i=0;i<bed.length;i++){
    const x=(i%width+.5-width/2)*dx,z=(Math.floor(i/width)+.5-height/2)*dx
    // Refract the bore over submerged shelves before it reaches the tower.
    const shoal=1.52*exp(-sq((x-6)/5)-sq((z+17+.34*x)/3.1))+1.24*exp(-sq((x+11)/6)-sq((z+16)/3.8))
    bed[i]=skerryBed(x,z)+(sets&&z< -9?shoal*ramp((z+25)/3)*ramp((-9-z)/3):0)
    const pulse=exp(-sq((z+13.1-.89*sin(.23*x))/3.51))
    // The leading bore spends part of its head crossing the shelves.
    // Reserve the high strike for the larger set arriving at the inlet.
    level[i]=flow*((sets?1.12:1.63)+.12*cos(.48*x))*pulse
  }
  const state=createRiverState(bed,level)
  for(let i=0;i<bed.length;i++)
    state[4*i+2]=state[4*i]*2*(sqrt(9.81*(depth+level[i]))-sqrt(9.81*depth))
  return state
}
