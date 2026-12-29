import {test} from 'node:test'
import assert from 'node:assert/strict'
import {PlaneGeometry,Scene,type WebGPURenderer} from 'three/webgpu'
import {createCoast} from '../src'

test('barrel uses existing surface and fixed ticks only on opted-in high grids',()=>{
  for(const quality of ['low','medium','high','full','ultra'] as const){
    for(const barrel of [true,false]){
      const scene=new Scene()
      const coast=createCoast(scene,(_x,z)=>.155*(z-9),{quality,barrel})
      const high=quality==='high'||quality==='full'||quality==='ultra'
      assert.equal(scene.children.length,high?3:2)
      const sheet=coast.mesh.getObjectByName('Shedding lip')
      assert.equal(!!sheet,barrel&&high)
      let released=0
      if(sheet&&'geometry' in sheet){
        const geometry=sheet.geometry as PlaneGeometry
        assert.equal(geometry.indirect!.array[1],0)
        geometry.addEventListener('dispose',()=>released++)
      }
      let count=0
      const renderer={hasInitialized:()=>true,compute(passes:{name:string}[]){
        if(Array.isArray(passes)&&passes.some(p=>p.name==='Overturn coastal mesh'))count++
      }} as unknown as WebGPURenderer
      coast.step(renderer,1/120)
      assert.equal(count,0)
      coast.step(renderer,1/120)
      coast.step(renderer,.05)
      assert.equal(count,barrel&&high?4:0)
      coast.dispose()
      coast.dispose()
      assert.equal(scene.children.length,0)
      assert.equal(released,sheet?1:0)
    }
  }
})

test('coast keeps the original grid by default',()=>{
  const coast=createCoast(new Scene(),(_x,z)=>z*.155)
  try{
    assert.equal(coast.mesh.geometry instanceof PlaneGeometry,true)
    assert.equal(coast.mesh.geometry.indirect,null)
  }finally{
    coast.dispose()
  }
})
