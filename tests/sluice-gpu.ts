import type {WebGPURenderer} from 'three/webgpu'
import {createRiverField} from '../src/river-field'
import {createRiverState,stepRiver} from '../src/river-solver'

export async function checkSluiceGPU(renderer:WebGPURenderer){
  const width=21,height=28,dx=.25
  const sluice={row:11,left:0,right:0}
  const options={width,height,dx,sluice,outletClosed:true,manning:.032}
  const split=sluice.row*width
  const stage=new Float32Array(width*height).fill(1.5,0,split)
  const bed=stage.map((_,i)=>i%width<3?.25:0)
  const state=createRiverState(bed,stage),tmp=state.slice()
  const field=createRiverField(state,options)
  function volume(a:Float32Array,from=0){
    let sum=0
    for(let i=from*4;i<a.length;i+=4)sum+=a[i]
    return sum*dx*dx
  }
  const mass=volume(state)
  let worst=0,totalError=0,transferred=0
  try{
    for(const [left,right,frames] of [[0,0,4],[-.043,.074,3],[-1.07,.87,7],[0,0,6]]){
      sluice.left=left;sluice.right=right
      field.setSluice(left,right)
      for(let j=0;j<frames;j++){
        field.step(renderer,1/60)
        stepRiver(state,tmp,1/120,options)
        stepRiver(tmp,state,1/120,options)
      }
      const data=new Float32Array(await renderer.getArrayBufferAsync(field.state))
      const foam=new Float32Array(await renderer.getArrayBufferAsync(field.foam))
      if(data.length!==state.length||!foam.every(Number.isFinite))throw Error('Bad sluice buffers')
      for(let i=0;i<data.length;i++)worst=Math.max(worst,Math.abs(data[i]-state[i]))
      const downstream=volume(data,split)
      if(!transferred&&!right&&(downstream!==0||foam.some((v,i)=>i%4===0&&v!==0)))
        throw Error('Dry dam leakage or spurious foam')
      if(right&&downstream<=transferred)throw Error('No discharge')
      if(!right&&Math.abs(downstream-transferred)>1e-5)throw Error('Closed gate leaked')
      transferred=downstream
      totalError=Math.max(totalError,Math.abs(volume(data)-mass))
    }
    if(!(worst<1e-4&&totalError<1e-5))throw Error('Sluice mismatch '+worst+' volume '+totalError)
    return {worst,totalError,transferred}
  }finally{field.dispose()}
}
