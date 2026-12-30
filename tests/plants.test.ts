import {meshStream} from '../demo/mesh-stream'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {BufferGeometry,Float32BufferAttribute,Vector3} from 'three/webgpu'
import {plantGeometry,plantTiles,shadePlants} from '../demo/plants'

test('plant meshes keep a common root and valid local indices at each detail level',async()=>{
  for(const kind of ['island','pachira','sumac','scrub','fir','fern']){
    const file=readFileSync(new URL('../demo/assets/flora-'+kind+'.bin',import.meta.url))
    const data=await meshStream(Uint8Array.from(file).buffer,'plant')
    let budget=40000
    for(let level=0;level<3;level++){
      const g=plantGeometry(data,level)
      const {position,uv,skyAccess}=g.attributes
      g.computeBoundingBox()
      assert.ok(Math.abs(g.boundingBox!.max.y-1)<.16,kind)
      assert.ok(Math.abs(g.boundingBox!.min.y)<.16,kind)
      assert.ok(g.index!.count<budget&&g.index!.count%3===0,kind)
      budget=g.index!.count
      for(const i of g.index!.array)assert.ok(i<position.count)
      for(const a of [uv,skyAccess])for(const x of a.array)assert.ok(x>=0&&x<=1,kind)
      if(level===2){
        assert.equal(budget,12)
        for(const offset of [0,4]){
          assert.ok(Math.abs(uv.getX(offset+1)-uv.getX(offset)-.5)<.0001)
          assert.equal(uv.getY(offset)-uv.getY(offset+2),1)
        }
      }
      g.dispose()
    }
  }
})

test('root contact darkens the ground without projecting onto ledges above the canopy',()=>{
  const land=new BufferGeometry()
  land.setAttribute('position',new Float32BufferAttribute([-2,0,0,-2,3,0,2,0,0],3))
  land.setAttribute('color',new Float32BufferAttribute(new Float32Array(9).fill(1),3))
  shadePlants(land,[{kind:'sumac',root:new Vector3(-2,0,0),height:1}],new Vector3(0,1,0))
  assert.ok(land.attributes.color.getX(0)<.3)
  assert.equal(land.attributes.color.getX(1),1)
  assert.equal(land.attributes.color.getX(2),1)
  land.dispose()
})

test('culling bounds include every transformed branch and its motion across stand boundaries',async()=>{
  const file=readFileSync(new URL('../demo/assets/flora-island.bin',import.meta.url))
  const shape=plantGeometry(await meshStream(Uint8Array.from(file).buffer,'plant'),0)
  const plants=Array.from({length:10},(_,i)=>({root:new Vector3(13*i-38,i,6*i),
    kind:'island' as const,height:i+1,width:1.4}))
  const tiles=plantTiles(shape,plants)
  assert.ok(tiles.length>1)
  assert.equal(tiles.reduce((sum,g)=>sum+g.instanceCount,0),plants.length)
  const v=new Vector3()
  for(const tile of tiles){
    const {position:p,plantRoot:a,plantPose:b}=tile.attributes
    for(let i=0;i<tile.instanceCount;i++){
      const h=a.getW(i)
      for(let j=0;j<p.count;j++){
        const x=p.getX(j),y=p.getY(j),z=p.getZ(j)
        v.set(x*b.getX(i)-z*b.getY(i)+y*y*b.getZ(i),y,z*b.getX(i)+x*b.getY(i)+y*y*b.getW(i))
        v.multiplyScalar(h).add(new Vector3().fromBufferAttribute(a,i))
        assert.ok(tile.boundingSphere!.containsPoint(v))
        for(const sign of [-1,1])
          assert.ok(tile.boundingBox!.containsPoint(v.clone().addScaledVector(new Vector3(.013*y*y+.008,.005,.004*y*y+.004),sign*h)))
      }
    }
    tile.dispose()
  }
  shape.dispose()
})
