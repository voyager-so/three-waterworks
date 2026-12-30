import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {Group,InstancedMesh,Matrix4,Scene,Vector3} from 'three/webgpu'
import {bluewaterPreset,createBluewater,createFloat} from '../src'
import {createGalleonMotion,displacementHull,speed} from '../demo/galleon-motion'
import {decodeShip,finishShip} from '../demo/galleon-model'
import {createWatch} from '../demo/galleon-crew'
import {stormRig} from '../demo/galleon-rig'
import {parsePreset} from '../demo/presets'
import {color,vec3} from 'three/tsl'

test('pinnace streams preserve material boundaries, dimensions and valid triangles',async()=>{
  const data=readFileSync(new URL('../demo/assets/galleon.bin',import.meta.url))
  const meshes=await decodeShip(Uint8Array.from(data).buffer)
  assert.equal(meshes.length,7)
  const positions=meshes.map(mesh=>mesh.attributes.position)
  const charts=meshes.map(mesh=>mesh.attributes.uv)
  for(const [i,chart] of charts.entries())assert.equal(chart.count,positions[i].count)
  const surface=readFileSync(new URL('../demo/assets/galleon-surface.bin',import.meta.url))
  await finishShip(meshes,Uint8Array.from(surface).buffer)
  meshes.forEach((mesh,i)=>{
    assert.equal(mesh.attributes.position,positions[i])
    assert.equal(mesh.attributes.uv,charts[i])
  })
  for(const mesh of meshes){
    const {position,normal,uv}=mesh.attributes
    assert.equal(position.count,normal.count)
    assert.equal(position.count,uv.count)
    assert.equal(mesh.index!.count%3,0)
    assert.ok(mesh.index!.array.every(i=>i<position.count))
    mesh.computeBoundingBox()
    mesh.dispose()
  }
  const rig=meshes[1].boundingBox!.getSize(new Vector3())
  assert.ok(rig.z>39&&rig.z<41&&rig.y>27)
  // The lower transom's old relief island is absent from the draw.
  const {position:p,uv}=meshes[0].attributes
  for(let i=0;i<p.count;i++){
    if(Math.abs(p.getX(i))<.39&&Math.abs(p.getY(i)-3.94)<.4&&p.getZ(i)<-16.3){
      assert.ok(uv.getX(i)<.91||Math.abs(uv.getY(i)-.105)>.05)
    }
  }
})

test('closed displacement proxy carries the loaded ship and rights a heel',()=>{
  const hull=displacementHull(),body=new Group(),boat=createFloat(body,{hull})
  const sample=()=>({height:0})
  const draft=boat.pressure(sample)!
  assert.ok(draft.volume>435&&draft.volume<465)
  assert.ok(Math.abs(draft.torque.z)<1)
  body.rotation.z=.2
  assert.ok(boat.pressure(sample)!.torque.z<0)
  hull.dispose()
})

test('fixed-step crossing sea motion is independent of display cadence',()=>{
  const preset=bluewaterPreset('gale')
  const sea=createBluewater(new Scene(),preset)
  const a=createGalleonMotion(sea),b=createGalleonMotion(sea)
  for(let i=0;i<120;i++)a.step(1/60)
  for(let i=0;i<60;i++)b.step(1/30)
  assert.ok(a.root.position.distanceTo(b.root.position)<1e-7)
  assert.ok(a.root.quaternion.angleTo(b.root.quaternion)<1e-6)
  assert.ok(Math.abs(a.root.position.z-2*speed)<1e-7)
  assert.ok(Math.abs(a.root.rotation.z)<.6)
  sea.dispose()
})

test('the first head sea buries the bow, ships water and clears the forefoot',()=>{
  const preset=bluewaterPreset('gale')
  const sea=createBluewater(new Scene(),{...preset,direction:1.07,swell:{...preset.swell!,direction:-1.18}})
  assert.ok(sea.waves.significantHeight>=8&&sea.waves.significantHeight<=12)
  const m=createGalleonMotion(sea)
  const bow=new Vector3()
  let wet=0,dry=0,impact=0,green=0,sternLift=0
  for(let i=0;i<240;i++){
    m.step(1/30)
    bow.set(0,0,13).applyMatrix4(m.root.matrixWorld)
    const h=m.elevation(bow.x,bow.z)-bow.y
    const row=((i+1)%96)*20
    assert.ok(Math.abs(m.history[row+14]-m.root.position.z)<1e-4)
    assert.ok(m.history[row+17]>=0&&m.history[row+17]<=1)
    // The forefoot is clear but still shedding water two seconds after impact.
    if(i===209)assert.ok(h<0&&m.history[row+17]>.15)
    const prev=(i%96)*20
    const height=(at:number)=>m.history[at+13]+13*m.history[at+9]
    assert.ok(Math.abs(m.history[row+18]-30*(height(row)-height(prev)))<1e-4)
    if(h>1)sternLift=Math.max(sternLift,m.history[row+16])
    wet=Math.max(wet,h)
    dry=Math.max(dry,-h)
    impact=Math.max(impact,m.impact)
    green=Math.max(green,m.green)
    assert.ok(Math.abs(m.root.rotation.x)<.45&&Math.abs(m.root.rotation.z)<.55)
    assert.ok(m.green>=0&&m.green<=1)
  }
  assert.ok(wet>2&&dry>3)
  assert.ok(sternLift>1)
  assert.ok(green>.5&&m.green<.18&&impact>.45)
  assert.ok(m.history.every(Number.isFinite))
  sea.dispose()
})

test('the watch plants both boots and keeps four grips on the turning wheel',()=>{
  const root=new Group(),watch=createWatch(root,vec3(0,1,0),color(0xffffff))
  function positions(name:string){
    const mesh=root.getObjectByName(name)
    assert.ok(mesh instanceof InstancedMesh)
    return Array.from({length:mesh.count},(_,i)=>{
      const m=new Matrix4()
      mesh.getMatrixAt(i,m)
      assert.ok(m.elements.every(Number.isFinite)&&m.determinant()>0)
      return new Vector3().setFromMatrixPosition(m)
    })
  }
  const boots=positions('Sea boots'),before=positions('Watch heads'),grips=positions('Grips')
  assert.equal(before.length,11)
  assert.equal(boots.length,22)
  root.rotation.set(.23,0,-.27)
  watch.pose(4.5,.87)
  assert.deepEqual(positions('Sea boots'),boots)
  assert.ok(positions('Watch heads')[4].y<before[4].y-.1)
  const after=positions('Grips')
  for(let i=0;i<4;i++){
    assert.ok(after[i].distanceTo(grips[i])>.05)
    assert.ok(Math.abs(after[i].distanceTo(new Vector3(0,6.6,-9.09))-.63)<1e-5)
  }
  positions('Brace falls and hand ropes')
  positions('Trouser legs and sleeves')
  watch.dispose()
  assert.equal(root.children.length,0)
})

test('the rig releases covered ropes and the close bow link stays local to the ship',()=>{
  const root=new Group(),rig=stormRig(root)
  assert.ok(root.getObjectByName('Standing rigging and guard wires'))
  rig.dispose()
  assert.equal(root.children.length,0)
  for(const scene of ['galleon','reef']){
    const preset=parsePreset(new URLSearchParams({scene,camera:'deckside'}))
    assert.equal(preset.camera,scene==='galleon'?'deckside':undefined)
  }
})
