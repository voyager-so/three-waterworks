import type {WebGPURenderer} from 'three/webgpu'
import {createRiverField} from '../src/river-field'
import {createRiverState} from '../src/river-solver'
import {marketHeight,townFootprints} from './town-layout'

export const FLOOD_GRID={width:192,height:288,dx:1/6} as const
export const GATE_Z=-19
export const GATE_RADIUS=5.3
const {width,height,dx}=FLOOD_GRID
const row=height/2+GATE_Z/dx

export function floodCurb(x:number,z:number){
  if(z<GATE_Z||(z>=-11&&z<=-7)||(z>=2.5&&z<=7.5))return false
  return Math.abs(x)>(z>=9&&z<=17?8.5:5.3)
}

export function floodBed(x:number,z:number,market=false){
  const building=townFootprints.some(r=>x>=r.minX&&x<=r.maxX&&z>=r.minZ&&z<=r.maxZ)
  return -.04*z+(building?5:floodCurb(x,z)?.22:market?marketHeight(x,z):0)
}

export function floodInitial(market=false){
  const bed=new Float32Array(width*height),stage=bed.slice()
  const options={...FLOOD_GRID,manning:.041,inletStage:3.16,inletSpeed:0,outletStage:-.96,
    sluice:{row,left:0,right:0}}
  for(let i=0;i<bed.length;i++){
    const x=(i%width+.5-width*.5)*dx,z=(Math.floor(i/width)+.5-height*.5)*dx
    bed[i]=floodBed(x,z,market)
    stage[i]=z<GATE_Z?options.inletStage:bed[i]
  }
  return {initial:createRiverState(bed,stage),options}
}

export function nextOpening(opening:number,target:number){
  return opening+Math.min(1/48,Math.max(-1/48,target-opening))
}

/** Recreate for a dry restart. Shut gates retain the downstream water. */
export function createFloodField(market=false){
  const {initial,options}=floodInitial(market)
  const field=createRiverField(initial,options)
  let opening=0,target=0,pending=0,disposed=false
  return {
    field,...FLOOD_GRID,
    get opening(){return opening},
    setGate(value:number){
      if(disposed)throw Error('Flood disposed')
      if(!Number.isFinite(value)||value<0||value>1)throw RangeError('Expected gate fraction in [0,1]')
      target=value
    },
    step(renderer:WebGPURenderer,dt:number){
      if(disposed)throw Error('Flood disposed')
      if(!Number.isFinite(dt)||dt<0)throw RangeError('Invalid flood interval')
      pending+=Math.min(dt,.05)
      while(pending+1e-10>=1/60){
        opening=nextOpening(opening,target)
        field.setSluice(-GATE_RADIUS*opening,GATE_RADIUS*opening)
        if(market){
          // A short sea incident on the sluice modulates both head and
          // discharge. Linear long waves have u = eta * sqrt(g/depth).
          const t=field.time
          const eta=.31*Math.sin(2.34*t)+.17*Math.sin(4.36*t)+.12*Math.sin(1.28*t)
          field.setInlet(options.inletStage+eta,2.11*eta)
        }
        field.step(renderer,1/60)
        pending-=1/60
      }
    },
    dispose(){disposed=true;field.dispose()},
  }
}
