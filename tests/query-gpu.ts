import {StorageBufferAttribute,WebGPURenderer} from 'three/webgpu'
import {createRiverQueries} from '../src/river-query'
import {createRiverField} from '../src/river-field'
export async function probe(){
  const renderer=new WebGPURenderer()
  await renderer.init()
  const state=new StorageBufferAttribute(12,4)
  for(let i=0;i<12;i++){
    const d=1+i%4+Math.floor(i/4)*.5
    state.setXYZW(i,d,d*1.5,-d*2,-.8)
  }
  state.setXYZW(11,0,0,0,5)
  const grid={width:4,height:3,dx:1,capacity:7}
  const q=createRiverQueries(state,grid)
  function near(a:number|undefined,b:number){
    if(a===undefined||!(Math.abs(a-b)<1e-5))throw Error(a+' != '+b)
  }
  const points=[{x:-1.5,z:-1},{x:-1.25,z:-.75},{x:-.75,z:-.25},{x:0,z:1},{x:1.5,z:1},{x:1.51,z:0}]
  try{
    const samples=await q.sample(renderer,points)
    for(let i=0;i<4;i++){
      const {x,z}=points[i],s=samples[i]
      near(s?.height,2.2+x+.5*z)
      near(s?.depth,3+x+.5*z)
      near(s?.velocity.x,1.5)
      near(s?.velocity.z,-2)
      near(s?.normal.x,-2/3)
      near(s?.normal.y,2/3)
      near(s?.normal.z,-1/3)
    }
    if(samples[4]!==null||samples[5]!==null)throw Error('Dry and out-of-bounds samples must be null')
    // Use a nonplanar cell to distinguish triangles from bilinear interpolation.
    state.setXYZW(0,3,1,5,-.8)
    state.needsUpdate=true
    const repeat=await q.sample(renderer,[points[2],points[1]])
    near(repeat[0]?.depth,2.125)
    near(repeat[1]?.depth,2.375)
    const edge=await q.sample(renderer,[{x:1.05,z:1}])
    near(edge[0]?.velocity.x,1.5)
    near(edge[0]?.velocity.z,-2)
    const live=createRiverField(new Float32Array(48).map((_,i)=>i%4===0?1:0),grid)
    const moving=createRiverQueries(live.state,grid)
    try{
      live.splash(-.5,0,1.4)
      live.step(renderer,1/60)
      const values=await moving.sample(renderer,[{x:-.5,z:0}])
      const cells=new Float32Array(await renderer.getArrayBufferAsync(live.state))
      near(values[0]?.depth,cells[20])
      near(values[0]?.velocity.x,cells[21]/cells[20])
      if(cells[20]===1)throw Error('Expected a disturbance')
      return {samples,repeat,live:values}
    }finally{moving.dispose();live.dispose()}
  }finally{q.dispose();state.dispose();renderer.dispose()}
}
