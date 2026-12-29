import {test} from 'node:test'
import assert from 'node:assert/strict'
import {PerspectiveCamera,StorageBufferAttribute,type WebGPURenderer} from 'three/webgpu'
import {barrelGrid} from '../src/coast/barrel-grid'
import {barrelClearance} from '../src/coast/barrel-clearance'

test('coast refinement starts coarse, covers partial tiles and collapses to the original diagonal',()=>{
  for(const size of [321,326,331]){
    const coords=new StorageBufferAttribute(size*size,4)
    const grid=barrelGrid(size,64,.2,coords)
    try{
      const {geometry}=grid
      const side=Math.sqrt(geometry.attributes.position.count)-1
      const tiles=Math.ceil((size-1+128)/side)**2
      assert.ok(.2/side<=.05)
      assert.deepEqual([...geometry.indirect!.array],[side*side*6,tiles,0,0,0])
      assert.equal(geometry.instanceCount,tiles*side*side)
      const index=geometry.index!.array
      const parent=(i:number)=>Math.round(i%(side+1)/side)+2*Math.round(Math.floor(i/(side+1))/side)
      const triangles:number[][]=[]
      for(let j=0;j<index.length;j+=3){
        const tri=[parent(index[j]),parent(index[j+1]),parent(index[j+2])]
        if(new Set(tri).size===3)triangles.push(tri)
      }
      assert.deepEqual(triangles,[[0,2,1],[2,3,1]])
    }finally{
      coords.dispose()
      grid.geometry.dispose()
      grid.dispose()
    }
  }
})

test('a view update owns and releases both indirect draw passes',()=>{
  const coords=new StorageBufferAttribute(321*321,4)
  const grid=barrelGrid(321,64,.2,coords)
  let released=0
  const renderer={compute(passes:Array<{addEventListener:(name:string,f:()=>void)=>void}>){
    assert.equal(passes.length,2)
    for(const pass of passes)pass.addEventListener('dispose',()=>released++)
  }} as unknown as WebGPURenderer
  try{
    grid.prepare(renderer,new PerspectiveCamera())
  }finally{
    grid.geometry.dispose()
    grid.dispose()
    coords.dispose()
  }
  assert.equal(released,2)
})

test('barrel clearance fades toward dry rocks, underwater cliffs and grid boundaries',()=>{
  const size=49,mid=(size*size-1)/2,state=new Float32Array(4*size*size)
  for(let i=0;i<size*size;i++)state[4*i+3]=-1.5
  for(const height of [1,-.5]){
    state[4*mid+3]=height
    const mask=barrelClearance(state,size,.2)
    assert.equal(mask[mid+1],0)
    assert.equal(mask[mid+24],0)
    assert.equal(mask[mid+12],1)
    for(let i=2;i<=12;i++){
      assert.ok(mask[mid+i]>=mask[mid+i-1])
      assert.equal(mask[mid+i],mask[mid-i*size])
      assert.ok(mask[mid+i]-mask[mid+i-1]<.25)
    }
  }
})
