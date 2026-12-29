import {test} from 'node:test'
import assert from 'node:assert/strict'
import type {WebGPURenderer} from 'three/webgpu'
import {createRiverField} from '../src/river-field'
import {createRiverState,stepRiver,riverTimeStep} from '../src/river-solver'
import {createFloodField,floodBed,floodCurb,floodInitial} from '../demo/flood-field'

const grid={width:12,height:20,dx:.25,outletClosed:true}
const row=7,split=grid.width*row,size=grid.width*grid.height,dt=1/120
function mass(a:Float32Array,first=0,dx=grid.dx){
  let total=0
  for(let i=first*4;i<a.length;i+=4)total+=a[i]
  return total*dx**2
}

test('a closed gate reflects both ways like independent reservoirs',()=>{
  const bed=Float32Array.from({length:size},(_,i)=>.3*Math.sin(i))
  const initial=createRiverState(bed,1,{velocityZ:1.8})
  for(let i=0;i<size;i++)initial[i*4+1]=.3*Math.cos(i)
  const gate=initial.slice(),separate=initial.slice()
  stepRiver(initial,gate,dt,{...grid,sluice:{row,left:.12,right:.12}})
  stepRiver(initial.subarray(0,4*split),separate.subarray(0,4*split),dt,{...grid,height:row})
  stepRiver(initial.subarray(4*split),separate.subarray(4*split),dt,{...grid,height:grid.height-row})
  assert.deepEqual(gate,separate)
})

test('partial openings scale dry-bed discharge by exact overlap and a fully open gate is transparent',()=>{
  const initial=createRiverState(new Float32Array(size),new Float32Array(size).fill(1,0,split))
  const free=initial.slice()
  stepRiver(initial,free,dt,grid)
  for(const [left,right] of [[0,0],[.05,.08],[-.14,.076],[-1.5,1.5]]){
    const a=initial.slice()
    stepRiver(initial,a,dt,{...grid,sluice:{row,left,right}})
    assert.ok(Math.abs(mass(a,split)-.5*Math.sqrt(9.81)*dt*(right-left))<1e-8)
    assert.ok(Math.abs(mass(a)-mass(initial))<1e-7)
    if(left===right)assert.deepEqual(a,initial)
    if(right===1.5)assert.deepEqual(a,free)
  }
})

test('abrupt throttling and reclosure conserve total and isolated volumes',()=>{
  let a=createRiverState(new Float32Array(size),new Float32Array(size).fill(1.75,0,split)),b=a.slice()
  const initial=mass(a),gate={row,left:0,right:0}
  let retained=0
  for(let i=0;i<300;i++){
    if(i===200)retained=mass(a,split)
    gate.left=i<200?-.35-.28*Math.sin(i):0
    gate.right=i<200?.6+.5*Math.cos(i):0
    assert.ok(riverTimeStep(a,grid)>=dt)
    stepRiver(a,b,dt,{...grid,sluice:gate})
    assert.ok(b.every((x,k)=>Number.isFinite(x)&&(k%4!==0||x>=0)))
    assert.ok(Math.abs(mass(b)-initial)<2e-6)
    if(i>=200)assert.ok(retained>0&&Math.abs(mass(b,split)-retained)<2e-6)
    ;[a,b]=[b,a]
  }
})

test('reject invalid and unconfigured barriers before dispatch',()=>{
  const state=new Float32Array(4*size)
  for(const [r,left,right] of [[0,0,0],[20,0,0],[.1,0,0],[1,1,-1],[1,-2,0],[1,0,Infinity]]){
    const options={...grid,sluice:{row:r,left,right}}
    assert.throws(()=>createRiverField(state,options),/sluice/)
    assert.throws(()=>stepRiver(state,state.slice(),dt,options),/sluice/)
  }
  const plain=createRiverField(state,grid)
  assert.throws(()=>plain.setSluice(0,0),/configured/)
  plain.dispose()
  const gate=createRiverField(state,{...grid,sluice:{row,left:0,right:0}})
  assert.throws(()=>gate.setSluice(NaN,1),/sluice/)
  gate.dispose()
  assert.throws(()=>gate.setSluice(0,0),/disposed/)
})

test('flood geometry leaves alleys, square and dry downstream cells, with no upstream bypass',()=>{
  const {initial,options}=floodInitial()
  assert.ok(floodCurb(5.8,0)&&!floodCurb(5.8,5)&&!floodCurb(-7,-9))
  assert.ok(!floodCurb(8,15)&&floodCurb(9,15))
  assert.ok(floodBed(-6.5,0)>4&&floodBed(7,-9)<1)
  assert.ok(floodBed(5.4,-19)>4&&floodBed(5.2,-19)<1)
  const result=initial.slice()
  stepRiver(initial,result,dt,options)
  assert.equal(mass(result,options.width*options.sluice.row,options.dx),0)
})

test('flood gate slews by simulation ticks under split frames and closes without draining cells',()=>{
  const a=createFloodField(),b=createFloodField()
  const renderer={compute(){}} as unknown as WebGPURenderer
  for(const target of [1,.43,0]){
    a.setGate(target);b.setGate(target)
    for(let tick=0;tick<25;tick++){
      a.step(renderer,1/30)
      for(let j=0;j<4;j++)b.step(renderer,1/120)
      assert.equal(a.opening,b.opening)
    }
    assert.equal(a.opening,target)
  }
  assert.throws(()=>a.setGate(1.01),RangeError)
  a.dispose();b.dispose()
  assert.throws(()=>a.setGate(.1),/disposed/)
})

test('market foundations raise the hydraulic bed but leave the closed street dry',()=>{
  const {initial,options}=floodInitial(true)
  const {width,height,dx,sluice}=options
  const next=initial.slice()
  assert.ok(riverTimeStep(initial,options)>=dt)
  stepRiver(initial,next,dt,options)
  assert.equal(mass(next,sluice.row*width,dx),0)
  for(const [x,z] of [[.38,-9.6],[3.19,-9.26]]){
    const i=Math.floor(x/dx+width/2),j=Math.floor(z/dx+height/2)
    const u=(i+.5-width/2)*dx,v=(j+.5-height/2)*dx
    const bed=initial[4*(i+j*width)+3]
    assert.equal(bed,Math.fround(floodBed(u,v,true)))
    assert.ok(bed>floodBed(u,v)+.18)
  }
})

test('the post waterline writes a separate render field and borrows the hydraulic bed',async()=>{
  const {floodWater}=await import('../demo/flood-water')
  const solver=createFloodField(true)
  const input=solver.field.state
  const contact=floodWater(input)
  assert.notEqual(contact.state,input)
  assert.equal(contact.state.count,input.count)
  assert.equal(contact.state.itemSize,4)
  let released=0,borrowed=0,passes=0
  input.addEventListener('dispose',()=>borrowed++)
  contact.state.addEventListener('dispose',()=>released++)
  for(const t of [0,1.5,5.5,0])contact.update({compute(node:{count:number}){
    passes++
    assert.equal(node.count,input.count)
  }} as unknown as WebGPURenderer,t)
  assert.equal(passes,4)
  contact.dispose()
  assert.equal(released,1)
  assert.equal(borrowed,0)
  solver.dispose()
})
