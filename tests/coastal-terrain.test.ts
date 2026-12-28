import assert from 'node:assert/strict'
import {test} from 'node:test'
import {BoxGeometry,Group,Mesh,PlaneGeometry,Scene} from 'three/webgpu'
import {bakeCoastalTerrain,bakeShoaling,createOcean} from '../src/index.js'

test('open sloping mesh supplies the same incident sea as an analytic depth map',()=>{
  const root=new Group()
  const ramp=new Mesh(new PlaneGeometry(82,82).rotateX(-Math.PI/2))
  ramp.geometry.applyMatrix4(ramp.matrix.makeShear(0,0,0,0,0,.125))
  ramp.matrix.identity()
  root.add(ramp)
  root.position.y=-1
  const reference=bakeShoaling((_x,z)=>1-z*.125)
  for(const size of [96,129,257]){
    const coast=bakeCoastalTerrain(root,{size})
    let released=0
    coast.shoaling.atlas.addEventListener('dispose',()=>released++)
    for(let j=0;j<size;j++){
      const z=64*j/(size-1)-32
      assert.equal(coast.waterline[j*size+Math.floor(size/2)]<0,z>=8)
    }
    for(const t of [0,1,3]){
      const v=coast.shoaling.sample(1,3,t,'reef')
      const expected=reference.sample(1,3,t,'reef')
      assert.ok(Math.abs(v.height-expected.height)<1e-5)
    }
    const sea=createOcean(new Scene(),coast)
    assert.equal(sea.simulation.size,size)
    assert.equal(sea.simulation.distance.array[0],2.5)
    sea.dispose()
    assert.equal(released,0)
    coast.dispose();coast.dispose()
    assert.equal(released,1)
  }
  reference.dispose()
  ramp.geometry.dispose()
})

test('ceiling keeps overhead geometry out of the coast and conservative cells block thin walls',()=>{
  const root=new Group()
  const bridge=new Mesh(new BoxGeometry(3,1,3))
  bridge.position.y=3
  const post=new Mesh(new BoxGeometry(.02,2,5))
  post.position.x=.1
  root.add(bridge,post)
  const n=129,mid=64*n+64
  for(const [options,dry] of [[{},true],[{ceiling:2},false],[{ceiling:2,conservative:true},true]] as const){
    const map=bakeCoastalTerrain(root,{size:n,...options})
    assert.equal(map.waterline[mid]<0,dry)
    map.dispose()
  }
  for(const options of [{size:31},{size:257.5},{size:1025},{fallbackDepth:0},{fallbackDepth:Infinity}]){
    assert.throws(()=>bakeCoastalTerrain(root,options),RangeError)
  }
  post.geometry.dispose();bridge.geometry.dispose()
})

test('rotated sea-level terrain stays dry across the full patch',()=>{
  const mesh=new Mesh(new PlaneGeometry(70,70))
  mesh.rotation.x=-Math.PI/2
  const dry=bakeCoastalTerrain(mesh)
  assert.ok(dry.waterline.every(d=>d<0))
  assert.equal(dry.shoaling.sample(0,-12,2,'reef').height,0)
  const clipped=bakeCoastalTerrain(mesh,{ceiling:0})
  assert.deepEqual(clipped.waterline,dry.waterline)
  assert.deepEqual(clipped.shoaling.atlas.array,dry.shoaling.atlas.array)
  dry.dispose()
  clipped.dispose()
  mesh.position.y=-.0001
  const wet=bakeCoastalTerrain(mesh)
  assert.ok(wet.waterline.every(d=>d>0))
  wet.dispose()
  mesh.visible=false
  const fallback=bakeCoastalTerrain(mesh,{fallbackDepth:1e-12})
  assert.ok(fallback.waterline.every(d=>d>0))
  fallback.dispose()
  assert.throws(()=>bakeCoastalTerrain(mesh,{fallbackDepth:1e100}),RangeError)
  mesh.geometry.dispose()
  if(!Array.isArray(mesh.material))mesh.material.dispose()
})

test('gameplay samples the current static shoreline, including rock overrides and boundary cells',()=>{
  const size=65
  const waterline=Float32Array.from({length:size*size},(_,i)=>i%size-32+.5*(Math.floor(i/size)-32))
  const ocean=createOcean(new Scene(),{size,waterline})
  const field=ocean.simulation
  assert.equal(field.shoreDistanceAt(.25,-.25),.125)
  assert.equal(field.shoreDistanceAt(-32,-32),-48)
  assert.equal(field.shoreDistanceAt(32,32),48)
  assert.equal(field.shoreDistanceAt(32.00001,32),null)
  assert.throws(()=>field.shoreDistanceAt(NaN,0),RangeError)
  field.setRocks([{x:2,z:1,radius:1.5}],{waterline})
  assert.equal(field.shoreDistanceAt(2,1),-1.5)
  field.setRocks([])
  assert.equal(field.shoreDistanceAt(2,1),2.5)
  ocean.dispose()
  assert.throws(()=>field.shoreDistanceAt(0,0))
})
