import {headland,stormState,stormInlet} from '../demo/beacon-bed'
import {riverTimeStep,stepRiver} from '../src/river-solver'
const flow=Number(process.argv[2]??1.5)
const steps=Number(process.argv[3]??1440)
let state=stormState(flow),out=new Float32Array(state.length)
let worst=0,deck=0,wall=0,peak=0
for(let t=0;t<steps;t++){
  const {stage,speed}=stormInlet(Math.floor(t/2)/60,flow)
  const cfg={...headland,inletStage:stage,inletSpeed:speed,outletStage:0,manning:.031}
  const cfl=1/(120*riverTimeStep(state,cfg))
  if(!Number.isFinite(cfl)||cfl>1)throw Error('CFL '+cfl+' at '+t)
  worst=Math.max(worst,cfl)
  stepRiver(state,out,1/120,cfg)
  ;[out,state]=[state,out]
  for(let i=0;i<state.length;i+=4){
    if(state[i]<0)throw Error('negative depth')
    if(state[i+3]>9)wall=Math.max(wall,state[i])
    if(Math.abs(state[i+3]-2.6)<.001&&deck<state[i]){deck=state[i];peak=t+1}
  }
  if(t%120===119)console.log({seconds:(t+1)/120,worst,deck,peak,wall})
}
