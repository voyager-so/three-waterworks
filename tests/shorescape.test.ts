import {meshStream} from '../demo/mesh-stream'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {Raycaster,Texture,Vector3} from 'three/webgpu'
import {shingle} from '../demo/bay-pebbles'
import {shoreMeshes} from '../demo/materials/bay-maps'
import {scannedStacks} from '../demo/stacks-scans'
import {stacks,tidalBed} from '../demo/tidal-bed'

test('the reduced arch clears the hydraulic channel at both detail levels',async()=>{
  const packed=readFileSync(new URL('../demo/assets/bay-shore.bin',import.meta.url))
  const file=new Uint8Array(await meshStream(Uint8Array.from(packed).buffer,'shore'))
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

test('thin runoff goes round a stone and leaves the contact shadow unchanged',async()=>{
  const {drainage}=await import('../demo/bay-pebbles')
  const width=29,height=21
  const data=new Uint8Array(width*height*2)
  const i=2*(14+10*width)
  data[i]=57
  data[i+1]=230
  drainage(data,width,height)
  assert.equal(data[i],57)
  assert.ok(data[i+1]<10)
  assert.ok(data[i+3]>data[i+7])
  assert.equal(data[i+3],data[i-1])
})

test('loose talus reuses the rock atlas and the four-mesh shoreline remains readable',async()=>{
  const packed=readFileSync(new URL('../demo/assets/bay-shore.bin',import.meta.url))
  const file=new Uint8Array(await meshStream(Uint8Array.from(packed).buffer,'shore'))
  const {talus,farRock}=shoreMeshes(Uint8Array.from(file).buffer)
  assert.ok(talus)
  assert.ok(talus.index!.count<farRock.index!.count/4)
  const {position,uv}=talus.attributes
  assert.equal(uv.count,position.count)
  for(const i of talus.index!.array)assert.ok(i<position.count)
  for(const v of uv.array)assert.ok(v>=-.5&&v<1.5)
  const bytes=8+10*position.count+2*talus.index!.count
  const original=shoreMeshes(Uint8Array.from(file.subarray(0,-bytes)).buffer)
  assert.equal(original.talus,undefined)
  assert.deepEqual(original.farRock.index!.array,farRock.index!.array)
})

test('the packed ledge has bounded indices and a complete texture chart',async()=>{
  const {ledgeMesh}=await import('../demo/materials/bay-maps')
  const file=readFileSync(new URL('../demo/assets/surf-reef.bin',import.meta.url))
  const mesh=ledgeMesh(await meshStream(Uint8Array.from(file).buffer,'reef'))
  try{
    const {uv,position}=mesh.attributes
    assert.equal(uv.count,position.count)
    assert.ok(mesh.index!.array.every(i=>i<position.count))
    assert.ok(uv.array.every(value=>value>=0&&value<=1))
    assert.ok(position.array.every(Number.isFinite))
    assert.throws(()=>ledgeMesh(new ArrayBuffer(6)),/Invalid reef/)
  }finally{mesh.dispose()}
})

test('the shelf boulder leaves open water on both sides of its hydraulic footprint',async()=>{
  const {boulderBed,reefX}=await import('../demo/bay-reef')
  assert.ok(boulderBed(reefX,6.4)>.25)
  for(const x of [reefX-1,reefX+1])assert.ok(boulderBed(x,6.4)<-.4)
  for(const z of [5.5,7.1])assert.ok(boulderBed(reefX,z)<-.4)
})

test('the central breaker clears the bay terrain and the detailed rock footprint',async()=>{
  const {bed}=await import('../demo/bay')
  const {boulderBed}=await import('../demo/bay-reef')
  // Include the terrain vertices and the coarser solver samples.
  for(const scale of [7,5,3]){
    for(let i=-3*scale;i<=-scale;i++)for(let j=5*scale;j<=7*scale;j++){
      const x=i/scale,z=j/scale
      assert.ok(Math.max(bed(x,z),boulderBed(x,z))<-.2,`Exposed rock at ${x}, ${z}`)
    }
  }
})
