import {test} from 'node:test'
import assert from 'node:assert/strict'
import {profileOptions,checkDevice,measureAll,summarize,type Entry} from '../scripts/profile-report'

const preset='scene=reef&camera=follow&reflections=off'
const options=profileOptions(['test',preset,'--frames','4','--warmup','1','--target','50'])
const device={vendor:'test',architecture:'example',description:'',isFallbackAdapter:false}
const base={scene:'reef',camera:'follow',reflections:false,adapter:device,start:0,width:1280,height:720,frames:4,warmup:1}
const wall={...base,samples:[10,15,25,20]}
const frame={samples:[0,7,8,12],calls:[1,1,1,1]}
const compute={samples:[.5,2],calls:[1,3]}
const gpu={...base,supported:true,timings:{frame,compute}}

test('profiles retain repeated studies with distinct settings, rejecting silently ignored flags',()=>{
  const o=profileOptions(['X',preset,'scene=reef&camera=orbit','--headed','--start','4'])
  assert.deepEqual(o.presets,[preset,'scene=reef&camera=orbit'])
  assert.equal(o.headed,true)
  assert.equal(o.start,4)
  assert.equal(o.software,false)
  assert.ok(profileOptions(['X']).presets.length>1)
  for(const args of [['--frames','0'],['--target','NaN'],['--width','1'],['--warmup','-1'],
    ['--software','--software'],['--headedx'],['scene=reef&camera=unknown'],['scene=reef&speed=1']])
    assert.throws(()=>profileOptions(['X',...args]))
})

test('fallback detection fails closed and validation withholds frame budgets',()=>{
  for(const d of [{...device,isFallbackAdapter:true},{...device,isFallbackAdapter:undefined},
    {...device,architecture:'SwiftShader'}, {...device,description:'llvmpipe'},
    {...device,architecture:'',vendor:''}]){
    assert.throws(()=>checkDevice(d,false),/Hardware/)
    checkDevice(d,true)
  }
  assert.equal(summarize('wall',wall,device,preset,{...options,software:true}).budget,undefined)
  assert.throws(()=>summarize('wall',{...wall,software:true},device,preset,options),/software/)
})

test('nearest-rank summaries use raw samples, count misses strictly, preserve intermittent groups',()=>{
  const a=summarize('wall',wall,device,preset,options)
  assert.deepEqual([a.p50,a.p95,a.budget],[15,25,{budgetMs:20,over:1,headroomP95:-5}])
  assert.deepEqual(wall.samples,[10,15,25,20])
  const b=summarize('gpu',gpu,device,preset,options)
  assert.equal(b.zeros,1)
  assert.equal(b.p50,7)
  assert.deepEqual(b.passes,[{name:'compute',p50:.5,p95:2,zeros:0,n:2}])
  const zeros={...gpu,timings:{frame:{...frame,samples:[0,0,0,0]}}}
  assert.equal(summarize('gpu',zeros,device,preset,options).budget,undefined)
})

test('malformed, unsupported and misconfigured measurements never receive a budget',()=>{
  for(const delta of [{width:1},{camera:'orbit'},{scene:'storm'},{reflections:true},{start:NaN},
    {adapter:{...device,vendor:'other'}},{frames:3},{warmup:0},{samples:[1,2,3]},
    {samples:[0,2,3,-1]},{samples:[1,2,3,NaN]}])
    assert.throws(()=>summarize('wall',{...wall,...delta},device,preset,options))
  assert.throws(()=>summarize('gpu',{...gpu,timings:{compute}},device,preset,options))
  const check=(delta:Partial<NonNullable<Entry['result']>>)=>
    assert.throws(()=>summarize('gpu',{...gpu,...delta},device,preset,options))
  check({supported:false})
  check({timings:{frame,compute:{...compute,calls:[1]}}})
  check({timings:{frame:{...frame,calls:[1,2,1,1]}}})
})

test('partial errors preserve earlier measurements, run remaining cases and checkpoint every result',async()=>{
  const checkpoints:number[]=[]
  let i=0
  const entries=await measureAll({...options,presets:[preset,preset]},async e=>{
    e.device=device
    if(++i===2)return {...gpu,supported:false}
    if(i===3)throw Error('timeout')
    return e.metric==='gpu'?gpu:wall
  },async rows=>{checkpoints.push(rows.length)})
  assert.deepEqual(checkpoints,[1,2,3,4])
  assert.equal(entries[0].summary?.p50,15)
  assert.match(entries[1].error!,/timestamp/)
  assert.match(entries[2].error!,/timeout/)
  assert.equal(entries[3].summary?.p95,12)
})

test('aborts on fallback and rejects a clock mismatch across fresh runs',async()=>{
  const run=(deviceOverride= device)=>measureAll(options,async(e:Entry)=>{
    e.device=deviceOverride
    return e.metric==='wall'?wall:{...gpu,start:1}
  },async()=>{})
  const failed=await run({...device,isFallbackAdapter:true})
  assert.equal(failed.length,1)
  assert.match(failed[0].error!,/Hardware/)
  const shifted=await run()
  assert.match(shifted[1].error!,/clocks/)
})

test('ocean profile rejects ignored mesh, mirror and shadow overrides',()=>{
  const tuned='scene=rescue&camera=follow&meshDensity=3&reflectionScale=.25&waveShadows=off'
  const values={...wall,scene:'rescue',meshDensity:3,reflectionScale:.25,waveShadows:false,reflections:true}
  assert.equal(profileOptions(['out',tuned]).presets[0],tuned)
  assert.doesNotThrow(()=>summarize('wall',values,device,tuned,options))
  for(const mismatch of [{meshDensity:8},{reflectionScale:.5},{waveShadows:true}]){
    assert.throws(()=>summarize('wall',{...values,...mismatch},device,tuned,options),/not applied/)
  }
  for(const params of ['scene=offshore&reflectionScale=.25','scene=reef&reflections=off&reflectionScale=.5',
    'scene=reef&waveShadows=on','scene=passage&waveShadows=true','scene=storm&meshDensity=2.5',
    'scene=reef&meshDensity=0','scene=passage&meshDensity=13','scene=river&meshDensity=4',
    'scene=sunset&reflectionScale=.12','scene=surf&reflectionScale=1.1']){
    assert.throws(()=>profileOptions(['out',params]),params)
  }
})

test('profile comparisons distinguish both particle experiments and surface fits',()=>{
  const query='scene=tank&camera=follow&anisotropy=1&bounce=0'
  const values={...wall,scene:'tank',anisotropy:true,bounce:false}
  assert.doesNotThrow(()=>summarize('wall',values,device,query,options))
  assert.throws(()=>summarize('wall',{...values,bounce:true},device,query,options),/bounce/)
  assert.throws(()=>summarize('wall',{...values,anisotropy:false},device,query,options),/anisotropy/)
})

test('reef captures and profiles can isolate depth refraction',()=>{
  const query=preset+'&shoaling=1'
  assert.equal(profileOptions(['out',query]).presets[0],query)
  assert.doesNotThrow(()=>summarize('wall',{...wall,shoaling:true},device,query,options))
  assert.throws(()=>summarize('wall',wall,device,query,options),/shoaling/)
  assert.throws(()=>profileOptions(['out','scene=surf&shoaling=1']))
})

test('GPU ball drop is a distinct capture and profile mode',()=>{
  const query='scene=tank&camera=follow&bounce=gpu'
  assert.equal(profileOptions(['out',query]).presets[0],query)
  const values={...wall,scene:'tank',bounce:'gpu'}
  assert.doesNotThrow(()=>summarize('wall',values,device,query,options))
  for(const bounce of [true,false])assert.throws(()=>summarize('wall',{...values,bounce},device,query,options),/bounce/)
  assert.throws(()=>profileOptions(['out','scene=flume&bounce=gpu']))
})

test('1080p suite pins the studies, measurement times and real adapter requirement',()=>{
  const run=profileOptions(['out','--suite1080'])
  assert.deepEqual([run.width,run.height,run.frames,run.warmup,run.target],[1920,1080,360,30,60])
  assert.deepEqual([run.cadence,run.headed,run.software],[true,true,false])
  assert.deepEqual(run.presets.map(p=>new URLSearchParams(p).get('scene')),
    ['reef','surf','offshore','passage','river','tank'])
  for(const extra of [['--width','512'],['--software'],['--frames','4'],[preset]]){
    assert.throws(()=>profileOptions(['out','--suite1080',...extra]),/fixed/)
  }
})

test('cadence includes outstanding work in throughput and counts long intervals',async()=>{
  const data={...wall,samples:[10,20,30,40],drainTailMs:25}
  const entries=await measureAll({...options,cadence:true},async e=>{
    e.device=device
    return e.metric==='gpu'?gpu:e.metric==='cadence'?data:wall
  },async()=>{})
  assert.deepEqual(entries.map(e=>e.metric),['cadence','wall','gpu'])
  const first=entries[0].summary!
  assert.equal(first.p95,40)
  assert.equal(first.budget,undefined)
  assert.deepEqual(first.cadence,{fps:32,longIntervals:1})
  assert.equal(summarize('cadence',data,device,preset,{...options,software:true}).cadence,undefined)
  for(const drainTailMs of [NaN,-1,undefined]){
    assert.throws(()=>summarize('cadence',{...data,drainTailMs},device,preset,options),/cadence/)
  }
  assert.throws(()=>summarize('cadence',{...data,samples:[0,10,20,30]},device,preset,options),/cadence/)
})

test('animation callbacks pipeline the sampled block between two fences',async()=>{
  const {benchmark}=await import('../demo/benchmark')
  const calls:string[]=[]
  const gpu={adapterInfo:device,queue:{async onSubmittedWorkDone(){calls.push('fence')}}}
  const globals={document:{hidden:false},requestAnimationFrame:(run:()=>void)=>{
    calls.push('raf')
    run()
  }}
  const saved=Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)] as const)
  Object.assign(globalThis,globals)
  try{
    const r=await benchmark({
      frames:3,warmup:1,cadence:true,canvas:{width:120,height:96} as HTMLCanvasElement,
      simulate:()=>calls.push('step'),render:()=>calls.push('draw'),device:gpu as unknown as GPUDevice,
    })
    assert.deepEqual(calls,[
      'raf','step','draw','fence',
      'raf','step','draw','raf','step','draw','raf','step','draw','fence','raf',
    ])
    assert.equal(r.samples.length,3)
    assert.ok(r.drainTailMs!>=0)
  }finally{
    for(const [key,descriptor] of saved){
      if(descriptor)Object.defineProperty(globalThis,key,descriptor)
      else Reflect.deleteProperty(globalThis,key)
    }
  }
})
