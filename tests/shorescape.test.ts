import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {Raycaster,Texture,Vector3} from 'three/webgpu'
import {shingle} from '../demo/bay-pebbles'
import {shoreMeshes} from '../demo/materials/bay-maps'
import {scannedStacks} from '../demo/stacks-scans'
import {stacks,tidalBed} from '../demo/tidal-bed'

test('the reduced arch clears the hydraulic channel at both detail levels',()=>{
  const file=readFileSync(new URL('../demo/assets/bay-shore.bin',import.meta.url))
  const source=shoreMeshes(Uint8Array.from(file).buffer)
  const maps=Array.from({length:4},()=>new Texture())
  for(const high of [false,true]){
    const {meshes,cameraFloor}=scannedStacks(source,maps,high)
    for(const {geometry} of meshes){
      const p=geometry.getAttribute('position')
      for(let i=0;i<p.count;i++){
        const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
        assert.ok(Number.isFinite(x+y+z))
        if(Math.abs(x)<10&&z>=-7&&z<0&&y<.85)assert.ok(tidalBed(x,z)>.09)
      }
    }
    const ray=new Raycaster(new Vector3(),new Vector3(0,1,0),0,12)
    for(const [x,z] of stacks.slice(0,2)){
      assert.ok(cameraFloor(x,z)>5)
      ray.ray.origin.set(x,-1,z)
      assert.ok(ray.intersectObjects(meshes).length)
    }
    for(const x of [-3,-2,-1,0,1,2]){
      ray.ray.origin.set(x,0,-4)
      assert.ok(ray.intersectObjects(meshes)[0]?.distance>3)
    }
    assert.ok(cameraFloor(4,9)<1)
    for(const m of meshes){m.geometry.dispose();m.material.dispose()}
  }
})

test('shingle leaves channels in the swash and preserves the bed across detail changes',()=>{
  const high=shingle(()=>0,true),low=shingle(()=>0,false)
  let wet=0,raised=0
  for(let i=-40;i<40;i++)for(let j=44;j<68;j++){
    const h=high.height(i/5,j/5)
    assert.equal(h,low.height(i/5,j/5))
    if(h>0)raised++
    else wet++
  }
  assert.ok(raised>30&&wet>raised)
  for(const {x,z} of high.rocks)assert.ok(high.height(x,z)>.045)
})
