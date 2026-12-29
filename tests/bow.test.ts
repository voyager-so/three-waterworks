import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Matrix4, Object3D, Scene } from 'three/webgpu'
import { createBluewater } from '../src/spectral/bluewater'
import { createBowSpray } from '../demo/bow'
import { bowRate, bowRows, createBowHistory } from '../demo/bow-history'
import { createVesselMotion } from '../demo/vessel'
import { createSpectralProbe } from '../src/spectral/probe'

function close(a:number,b:number,tolerance=1e-4){
  assert.ok(Math.abs(a-b)<tolerance,a+' vs '+b)
}
const forward=(vz:number)=>({vx:0,vz,heading:0,impact:.24})
test('bow launch rows track time through variable rates, pauses, seeks and teleports',()=>{
  const h=createBowHistory()
  const m=new Matrix4()
  for(const t of [0,.003,.043,.051,.89,.89,1.4,2.0213]){
    const frame=h.update(t,m.makeTranslation(0,.1,t*8),forward(8))
    close(frame.distance,t*8)
    for(let j=0;j<bowRows;j++)close(h.data[j*16+2],8*(t-j/bowRate))
  }
  const before=h.data.slice()
  const paused=h.update(2.0213,m,forward(8))
  assert.deepEqual(h.data,before)
  close(paused.distance,8*2.0213)
  const jump=h.update(2.04,m.makeTranslation(0,0,5200),forward(6))
  assert.equal(jump.distance,0)
  close(h.data[16*30+2],5194)
  assert.equal(h.update(.2,m.makeTranslation(0,0,-3000),forward(4)).distance,0)
  close(h.data[16*30+2],-3004)
  assert.throws(()=>h.update(Infinity,m,forward(3)),RangeError)
})
test('throttle integrates actual distance and forward speed gates the bow',()=>{
  const h=createBowHistory(),m=new Matrix4()
  assert.equal(h.update(0,m,forward(0)).active,false)
  for(const t of [.05,.1,.13,.24,.47,.8,1]){
    const result=h.update(t,m.makeTranslation(0,0,4*t*t),forward(8*t))
    close(result.distance,4*t*t)
  }
  const stopped=h.update(1.1,m,forward(0))
  close(stopped.distance,4.4)
  assert.ok(stopped.active)
  close(h.data[16*3+14],8)
  assert.equal(h.update(2.9,m,forward(-3)).active,false)
})
test('port and starboard launches persist through abrupt steering across the heading branch',()=>{
  const h=createBowHistory(),m=new Matrix4()
  for(let i=0;i<=120;i++){
    const t=i/60
    const yaw=Math.PI-1+t
    const heading=Math.atan2(Math.sin(yaw),Math.cos(yaw))
    const vx=6*Math.sin(yaw),vz=6*Math.cos(yaw)
    const frame=h.update(t,m.makeRotationY(heading).setPosition(-vz,0,vx),{heading,vx,vz,impact:.5})
    if(i>0)close(frame.yaw,1)
    close(frame.speed,6)
    close(frame.slip,0)
  }
  const past=16*bowRate
  close(h.data[past],6)
  close(h.data[past+2],0)
  close(h.data[past+3],0)
  close(h.data[past+7],-1)
  close(h.data[past+15],1)
  const slip=h.update(2.04,m.makeRotationY(0),{vx:2,vz:8,heading:0,impact:0})
  close(slip.slip,2)
})
test('legacy rescue motion, idle, disabled spray and disposal leave the borrowed ocean alone',()=>{
  const scene=new Scene()
  const sea=createBluewater(scene,{size:128})
  const n=scene.children.length
  const root=new Object3D()
  const motion=createVesselMotion(root,createSpectralProbe([]))
  const spray=createBowSpray(scene,root,sea.waves,sea.sky)
  const visible=()=>scene.children.slice(n).filter(obj=>obj.visible).length
  spray.update(0,forward(0))
  assert.equal(visible(),0)
  for(let i=1;i<60;i++){
    const t=i/30
    spray.update(t,motion.update(t))
    assert.equal(visible(),3)
  }
  spray.update(2,motion.update(2),false)
  assert.equal(visible(),0)
  spray.update(2.1,forward(0))
  assert.equal(visible(),1)
  spray.update(4,forward(0))
  assert.equal(visible(),0)
  spray.dispose();spray.dispose()
  assert.equal(scene.children.length,n)
  assert.throws(()=>spray.update(0,forward(4)),/disposed/)
  sea.dispose()
})

test('both rails share a single spray composite and respect the spray control',()=>{
  const scene=new Scene()
  const sea=createBluewater(scene,{size:128})
  const n=scene.children.length
  const spray=createBowSpray(scene,new Object3D(),sea.waves,sea.sky,undefined,true)
  try{
    for(const enabled of [true,false,true]){
      spray.update(.1,forward(8),enabled)
      const layers=scene.children.slice(n)
      assert.deepEqual(layers.map(mesh=>mesh.name).sort(),['Breaking bow shoulder','Breaking bow shoulder','Spray scattering'])
      assert.ok(layers.every(mesh=>mesh.visible===enabled))
    }
  }finally{spray.dispose();assert.equal(scene.children.length,n);sea.dispose()}
})

test('cutter capture records skipped turns without counting presentation twice',()=>{
  const scene=new Scene(),root=new Object3D()
  const sea=createBluewater(scene,{size:128})
  const spray=createBowSpray(scene,root,sea.waves,sea.sky)
  try{
    for(let i=0;i<=120;i++){
      const t=i/60
      root.rotation.y=t
      root.position.set(-6*Math.cos(t),0,6*Math.sin(t))
      const pose={vx:6*Math.sin(t),vz:6*Math.cos(t),heading:t,impact:.5}
      spray.record(t,pose)
      if(i===0||i===120)spray.update(t,pose)
      const track=spray.record(t,pose)
      close(track.distance,6*t)
      if(i)close(track.yaw,1)
    }
  }finally{spray.dispose();sea.dispose()}
})
