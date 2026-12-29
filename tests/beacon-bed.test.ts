import assert from 'node:assert/strict'
import {test} from 'node:test'
import {stormInlet,headland,stormState,skerryBed} from '../demo/beacon-bed'
import {riverTimeStep} from '../src/river-solver'
import {offshoreRing} from '../demo/beacon-weather'

test('storm presets start inside the stable interval with a dry platform',()=>{
  const {dx,width}=headland
  for(const flow of [.25,1,1.5]){
    const s=stormState(flow)
    assert.ok(riverTimeStep(s,headland)>1/120)
    for(let i=0;i<width;i++){
      assert.equal(s[4*i+3],-3)
      assert.ok(Math.abs(s[4*i+2])<.0003) // Gaussian pulse tail
    }
    for(let i=0;i<700;i++){
      const {stage,speed}=stormInlet(i/60,flow)
      assert.ok(2*Math.sqrt(9.81*(3+stage))+Math.abs(speed)<120*dx)
    }
    assert.ok([...s.filter((_,i)=>i%4===0&&s[i+3]>2.55)].every(h=>h===0))
  }
  assert.equal(skerryBed(-2,0),10)
  assert.equal(skerryBed(-5,0),2.6)
})

test('the outer sea samples exactly the perimeter of the simulation',()=>{
  const g=offshoreRing(),{width:n,dx}=headland
  const {position,sourceCell}=g.attributes
  const edge=new Set<number>()
  for(let i=0;i<position.count;i++){
    const x=position.getX(i),z=position.getZ(i),id=sourceCell.getX(i)
    assert.ok(id>=0&&id<n*n)
    if(Math.max(Math.abs(x),Math.abs(z))>(n-1)*dx/2+.001)continue
    assert.ok(Math.abs(x-(id%n+.5-n/2)*dx)<.00001)
    assert.ok(Math.abs(z-(Math.floor(id/n)+.5-n/2)*dx)<.00001)
    edge.add(id)
  }
  assert.equal(edge.size,4*(n-1))
  g.dispose()
})

test('gallery sets have one large arrival per four crests and stay within the inlet speed bound',()=>{
  const peaks=[0,1,2,3,4,5,6,7].map(i=>stormInlet(i*5.8,1,true).stage)
  assert.deepEqual(peaks.map(y=>y>2),[false,false,true,false,false,false,true,false])
  for(const flow of [.25,1,1.5]){
    assert.ok(riverTimeStep(stormState(flow,true),headland)>1/120)
    for(let i=0;i<24*60;i++){
      const {stage,speed}=stormInlet(i/60,flow,true)
      assert.ok(2*Math.sqrt(9.81*(3+stage))+Math.abs(speed)<120*headland.dx)
    }
  }
})
