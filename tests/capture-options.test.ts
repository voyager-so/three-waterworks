import { test } from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {captureOptions,captureOutputs} from '../scripts/capture-options'

test('filmic cadences round absolute time, never accumulated frame duration',()=>{
  const run=captureOptions(['dir','scene=ballast&flow=.25','25','60'])
  assert.deepEqual(run.ticks.slice(0,6),[60,63,65,68,70,73])
  assert.equal(run.ticks[24],120)
  const oddRate=captureOptions(['dir','scene=storm&lightning=off','2901','0','29'])
  assert.equal(oddRate.ticks.at(-1),6000)
})
test('reject ambiguous presets and invalid frame schedules',()=>{
  for(const query of ['','scene=surf&manual','scene=surf&camera=jets','scene=reef&flow=12',
    'scene=reef&flow=.3&flow=.4','scene=reef&speed=1','scene=reef&sky=blue','scene=surf&foam=NaN'])
    assert.throws(()=>captureOptions(['dir',query]))
  for(const args of [['-1'],['0'],['10','-1'],['10','1','61'],['10','1','30','200.5']])
    assert.throws(()=>captureOptions(['dir','scene=tank',...args]))
})

test('the plankton intensity belongs only to the night inlet',()=>{
  assert.equal(captureOptions(['out','scene=night&glow=0']).scene,'night')
  assert.throws(()=>captureOptions(['out','scene=night&glow=3']))
  assert.throws(()=>captureOptions(['out','scene=reef&glow=1']))
})

test('ellipsoid reconstruction is optional on tank and flume captures only',()=>{
  for(const scene of ['tank','flume'])for(const setting of ['0','1']){
    const preset='scene='+scene+'&anisotropy='+setting
    assert.equal(captureOptions(['out',preset]).preset,preset)
  }
  for(const preset of ['scene=tank&anisotropy=on','scene=flume&anisotropy=2',
    'scene=reef&anisotropy=1','scene=tank&anisotropy=0&anisotropy=1'])
    assert.throws(()=>captureOptions(['out',preset]))
})

test('paired captures label both outputs and keep identical timing and camera settings',()=>{
  for(const query of ['scene=tank&bounce=gpu&camera=low','scene=flume&layout=piles']){
    const options=captureOptions(['out',query,'3','57','24','768','432','--pair'])
    const outputs=captureOutputs(options)
    assert.equal(outputs.length,2)
    assert.equal(options.preset,query+'&anisotropy=1')
    for(const [index,name] of ['ellipsoids','spheres'].entries()){
      assert.deepEqual(outputs[index],{
        directory:join('out',name),scene:options.scene,preset:query+'&anisotropy='+(1-index),
        fps:24,ticks:[57,60,62],viewport:{width:768,height:432},
      })
    }
  }
  assert.equal(captureOutputs(captureOptions(['out','scene=tank','--pair'])).length,2)
  assert.deepEqual(captureOutputs(captureOptions(['out','scene=tank'])),[
    {directory:'out',scene:'tank',preset:'scene=tank',fps:24,ticks:[0],viewport:{width:640,height:360}},
  ])
})

test('paired fits require a supported scene and unambiguous settings',()=>{
  for(const query of ['scene=surf','scene=tank&anisotropy=0','scene=flume&anisotropy=1'])
    assert.throws(()=>captureOptions(['out',query,'--pair']),/--pair/)
  assert.throws(()=>captureOptions(['out','scene=tank','--pair','--pair']))
  assert.throws(()=>captureOptions(['out','scene=tank','--pair','1']))
})
