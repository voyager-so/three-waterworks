import type {Region} from '../demo/temporal.js'

interface Capture {
  viewport:{width:number,height:number}
  ticks:number[]
}

/** Use the exact solver clock, including irregular frame intervals. The
 * four normalized regions correspond to the original sunset framing. */
export function temporalPlan(capture?:Capture,requested?:number){
  const {width,height}=capture===undefined?{width:640,height:360}:capture.viewport
  const count=requested??(capture===undefined?10:capture.ticks.length)
  if(![width,height,count].every(Number.isSafeInteger)||count<3||count>10000||
     width<64||height<64||width>8192||height>8192)throw RangeError('Invalid capture dimensions or count')
  const ticks=capture===undefined?Array.from({length:count},(_,i)=>Math.round(i*60/24)):capture.ticks.slice(0,count)
  if(!Array.isArray(ticks)||ticks.length!==count||
     ticks.some((t,i)=>!Number.isSafeInteger(t)||t<0||(i>0&&t<=ticks[i-1])))
    throw RangeError('Expected an increasing capture clock and enough frames')
  function area(left:number,top:number,right:number,bottom:number):Region{
    const x=Math.round(left*width/640),y=Math.round(top*height/360)
    return {x,y,width:Math.round(right*width/640)-x,height:Math.round(bottom*height/360)-y}
  }
  return {width,height,ticks,regions:{
    water:area(0,126,640,360),horizon:area(0,112,640,144),
    near:area(0,270,640,360),sun:area(266,144,374,360),
  }}
}
