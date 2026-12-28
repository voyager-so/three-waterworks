import {WebGPURenderer} from 'three/webgpu'
import {createRiverField} from '../src/river-field'
import {stepRiver} from '../src/river-solver'
import {headland,stormState,stormInlet} from '../demo/beacon-bed'

/** Match the first wave at the platform and after splitting into the lee. */
export async function probe(){
  const renderer=new WebGPURenderer()
  await renderer.init()
  const options={...headland,manning:.031,inletStage:0,inletSpeed:0,outletStage:0}
  let a=stormState(1.5),b=new Float32Array(a.length)
  const field=createRiverField(a.slice(),options)
  const checkpoints=[]
  try{
    for(let i=0;i<132;i++){
      const {stage,speed}=stormInlet(i/60,1.5)
      options.inletStage=stage
      options.inletSpeed=speed
      field.setInlet(stage,speed)
      field.step(renderer,1/60)
      stepRiver(a,b,1/120,options)
      stepRiver(b,a,1/120,options)
      if(![30,77,132].includes(i+1))continue
      const data=new Float32Array(await renderer.getArrayBufferAsync(field.state))
      let deck=0,reference=0,error=0,delta=0
      if(data.length!==a.length)throw Error('Incomplete readback')
      for(let j=0;j<data.length;j+=4){
        if(!(data[j]>=0)||!Number.isFinite(data[j+1]+data[j+2])||a[j+3]!==data[j+3])throw Error('Invalid state at '+j)
        error+=Math.abs(data[j]-a[j])
        delta+=data[j]-a[j]
        if(a[j+3]>9&&data[j]!==0)throw Error('Flooded tower')
        if(Math.abs(a[j+3]-2.6)<.001){
          deck=Math.max(deck,data[j])
          reference=Math.max(reference,a[j])
        }
      }
      const volume=delta*headland.dx**2
      const mae=error*4/a.length
      if(!(mae<.0002&&Math.abs(volume)<.03&&Math.abs(deck-reference)<.005))
        throw Error(JSON.stringify({mae,volume,deck,reference}))
      if(i===76&&deck<2)throw Error('Expected platform overtopping')
      checkpoints.push({tick:i+1,deck,reference,mae,volume})
    }
    return checkpoints
  }finally{field.dispose();renderer.dispose()}
}
