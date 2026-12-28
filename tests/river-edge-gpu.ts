import { StorageBufferAttribute, type Node, type WebGPURenderer } from 'three/webgpu'
import { Fn, instanceIndex, storage, vec2, vec4, wgslFn, float, select, uint } from 'three/tsl'
import { riverLevelWGSL } from '../src/river-surface'

/** The water plane has six incident edges. Check every neighbour subset,
 * including a lone diagonal. Evaluate the actual vertex function without
 * any rasterization or readback of the river solver. */
export async function checkRiverEdgeGPU(renderer:WebGPURenderer){
  const rows:number[]=[], expected:number[]=[]
  for(const stage of [-1,2]){
    for(const wet of [false,true]){
      for(let mask=0;mask<64;mask++){
        const depth=wet?.5:0
        rows.push(depth,0,0,stage+(wet?-.5:1))
        for(let j=0;j<6;j++){
          const d=mask&(1<<j)?(j+1)/8:0
          rows.push(d,0,0,stage+(d?-d:2+j))
        }
        const high=!wet&&mask===0
        expected.push(stage+(high?1:0),0,0,wet?.5:high?0:-1)
      }
    }
  }
  // A plane of constant, positive depth should preserve its grade.
  for(const bed of [2,1.875,2.125,2.25,1.75,2.375,1.625])rows.push(.25,0,0,bed)
  expected.push(2.25,.5,-1,.25)
  // Same height samples, twice the spacing, downstream extension beyond
  // the last row of a 13 × 9 grid. A two-metre continuation falls .25 m.
  rows.push(...rows.slice(-28))
  expected.push(2,.25,-.5,.25)
  const n=expected.length/4
  const samples=new StorageBufferAttribute(new Float32Array(rows),4)
  const result=new StorageBufferAttribute(n,4)
  const input=storage(samples,'vec4').toReadOnly()
  const output=storage(result,'vec4')
  const level=wgslFn(riverLevelWGSL)
  const pass=Fn(()=>{
    const cell=(offset:number)=>input.element(instanceIndex.mul(7).add(offset))
    const grid=select(instanceIndex.equal(uint(n-1)),vec4(13,9,.5,2),vec4(128,256,.25,3))
    const sample=level({p:vec2(0,4),grade:float(.125),grid,c:cell(0),w:cell(1),e:cell(2),
      n:cell(3),s:cell(4),ne:cell(5),sw:cell(6)}) as Node<'vec4'>
    output.element(instanceIndex).assign(sample)
  })().compute(n)
  try{
    renderer.compute(pass)
    const values=new Float32Array(await renderer.getArrayBufferAsync(result))
    let error=0
    for(let i=0;i<expected.length;i++){
      error=Math.max(error,Math.abs(values[i]-expected[i]))
      if(!(error<2e-6))throw Error('Wet edge case '+Math.floor(i/4)+' component '+(i%4)+': '+values[i]+' expected '+expected[i])
    }
    return {cases:n,error}
  }finally{
    pass.dispose()
    samples.dispose()
    result.dispose()
  }
}
