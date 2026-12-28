import test from 'node:test'
import assert from 'node:assert/strict'
import { BatchedMesh, BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Scene, TorusGeometry } from 'three/webgpu'
import { bakeWaterline,createOcean } from '../src/index.js'

const n=257
const cell=(x:number,z:number)=>(32+z)*4*n+(32+x)*4

test('slice at the water level, ignoring spans, dry objects and submerged foundations',()=>{
  const pier=new Group()
  pier.position.set(5,0,2)
  for(const [x,y] of [[-2,0],[2,0],[0,3],[0,-3]]){
    const m=new Mesh(new BoxGeometry(1.25,2,1.25))
    m.position.set(x,y,0)
    pier.add(m)
  }
  const d=bakeWaterline([pier])
  assert.equal(d[cell(3,2)],-.625)
  assert.equal(d[cell(7,2)],-.625)
  assert.equal(d[cell(5,2)],1.375)
  assert.equal(d[cell(5,9)],2.5)
  assert.equal(bakeWaterline([pier],n,3)[cell(5,2)],-.625)
})

test('a concave annular cut retains water in the middle',()=>{
  const ring=new Mesh(new TorusGeometry(4,1,24,48))
  ring.rotation.x=Math.PI/2
  const d=bakeWaterline([ring])
  assert.ok(d[cell(0,0)]>2)
  assert.ok(d[cell(4,0)]<-.75)
  assert.ok(d[cell(0,4)]<-.75)
  assert.ok(d[cell(6,0)]>.75)
})
test('overlapping and mirrored instances union under nested transforms',()=>{
  const m=new InstancedMesh(new BoxGeometry(4,4,2).toNonIndexed(),new MeshBasicMaterial(),2)
  m.setMatrixAt(0,new Matrix4().makeTranslation(1,0,0))
  m.setMatrixAt(1,new Matrix4().makeTranslation(-1,0,0))
  const parent=new Group()
  parent.add(m)
  parent.scale.x=-1
  parent.rotation.y=Math.PI/2
  const d=bakeWaterline([m])
  assert.ok(d[cell(0,0)]<0&&d[cell(0,2)]<0&&d[cell(2,0)]>0)
})
test('a replacement field is validated and copied before changing obstacle state',()=>{
  const d=bakeWaterline([new Mesh(new BoxGeometry(2,2,2))])
  const scene=new Scene()
  const ocean=createOcean(scene,{waterline:d,rocks:[{x:8,z:0,radius:1}]})
  try{
    const field=ocean.simulation
    const v=field.distance.version
    d.fill(NaN)
    assert.throws(()=>field.setRocks([],{waterline:d}),RangeError)
    assert.throws(()=>field.setRocks([],{waterline:new Float32Array(4)}),RangeError)
    assert.equal(field.distance.version,v)
    assert.ok(field.distance.array[cell(0,0)]<0)
    assert.ok(field.distance.array[cell(8,0)]<0)
    field.setRocks([])
    assert.ok(field.distance.array.every(v=>v===2.5))
  }finally{ocean.dispose()}
})
test('a BatchedMesh needs an explicit collision proxy',()=>{
  const group=new BatchedMesh(1,24,36,new MeshBasicMaterial())
  const id=group.addInstance(group.addGeometry(new BoxGeometry(3,3,3)))
  group.setMatrixAt(id,new Matrix4().makeTranslation(10,0,0))
  try{assert.throws(()=>bakeWaterline([group]),/BatchedMesh/)}finally{group.dispose()}
})
