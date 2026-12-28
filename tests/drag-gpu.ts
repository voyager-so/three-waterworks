import {WebGPURenderer,StorageBufferAttribute} from 'three/webgpu'
import {createRiverDrag} from '../src/river-drag'
import {createRiverField} from '../src/river-field'
import {riverTimeStep} from '../src/river-solver'

export async function probe(){
  const renderer=new WebGPURenderer()
  await renderer.init()
  const grid={width:80,height:56,dx:.125,outletClosed:true}
  const state=new StorageBufferAttribute(grid.width*grid.height,4)
  const sections=[{x:0,z:0,bottom:0,width:1.7,length:2.8}]
  const drag=createRiverDrag(state,{...grid,sections})
  const pose={x:0,y:-.5,z:0,heading:Math.PI/2,vx:6,vz:0}
  function reset(u=0){
    for(let i=0;i<state.count;i++)state.setXYZW(i,.5,u*.5,0,-.5)
    state.needsUpdate=true
  }
  async function read(){
    const a=new Float32Array(await renderer.getArrayBufferAsync(state))
    let thrust=0,lateral=0,spread=0
    for(let i=0;i<state.count;i++){
      if(a[i*4]!==.5||a[i*4+3]!==-.5)throw Error('Drag modified mass or terrain')
      thrust+=a[i*4+1]
      lateral+=a[i*4+2]
      spread+=Math.abs(a[i*4+2])
    }
    return {thrust,lateral,spread}
  }
  try{
    reset()
    drag.apply(renderer,{body:{...pose,y:.1}})
    const dry=await read()
    reset(1.125)
    drag.apply(renderer,{body:{...pose,vx:1.125}})
    const carried=await read()
    reset()
    drag.apply(renderer,{body:pose})
    const hit=await read()
    reset()
    drag.apply(renderer,{body:{...pose,vx:-6}})
    const reverse=await read()
    if(dry.thrust||dry.spread||carried.spread||carried.thrust!==state.count*.5625||
      !(hit.thrust>10&&hit.spread>10&&Math.abs(hit.lateral)<.0001&&Math.abs(reverse.thrust+hit.thrust)<.0001))
      throw Error(JSON.stringify({dry,carried,hit,reverse}))
    reset()
    const river=createRiverField(state.array.slice() as Float32Array,grid)
    const moving=createRiverDrag(river.state,{...grid,sections})
    let worst=0,peak=0,error=0
    try{
      for(let i=0;i<60;i++){
        moving.apply(renderer,{body:{...pose,x:(i-30)*.1}})
        river.step(renderer,1/60)
        if(i%6!==5)continue
        const data=new Float32Array(await renderer.getArrayBufferAsync(river.state))
        let sum=0
        for(let j=0;j<data.length;j+=4){
          if(!(data[j]>=0))throw Error('Negative depth')
          sum+=data[j]
          peak=Math.max(peak,data[j])
        }
        worst=Math.max(worst,1/(120*riverTimeStep(data,grid)))
        error=Math.max(error,Math.abs(sum-state.count*.5)*grid.dx**2)
      }
      if(!(worst<1&&peak>.55&&error<.0001))throw Error(JSON.stringify({worst,peak,error}))
    }finally{moving.dispose();river.dispose()}
    return {hit,reverse,peak,worst,error}
  }finally{drag.dispose();state.dispose();renderer.dispose()}
}
