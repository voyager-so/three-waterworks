import type {WebGPURenderer} from 'three/webgpu'

const now=()=>performance.now()
const ms=Math.round

// Total request time with overlapping downloads counted once.
export function networkTime(entries:Pick<PerformanceResourceTiming,'startTime'|'responseEnd'>[]){
  let end=0,total=0
  for(const entry of entries.slice().sort((a,b)=>a.startTime-b.startTime)){
    total+=Math.max(0,entry.responseEnd-Math.max(end,entry.startTime))
    end=Math.max(end,entry.responseEnd)
  }
  return total
}

function resources(){
  return [...performance.getEntriesByType('navigation'),...performance.getEntriesByType('resource')] as PerformanceResourceTiming[]
}

// Measure only this renderer and device. No global prototypes or persistent
// hooks. WebGPU call times are CPU costs. A queue fence includes driver work.
export function loadTiming(start=0){
  const entered=now()
  const requests=()=>resources().filter(r=>r.startTime>=start)
  const scripts=requests().filter(r=>r.initiatorType==='script'||/\.js($|\?)/.test(r.name))
  const js=scripts.length?entered-Math.max(...scripts.map(r=>r.responseEnd)):0
  const output=document.createElement('pre')
  output.id='timing'
  document.body.append(output)
  let nodes=0,modules=0,sync=0,async=0,upload=0,warm=0,cpu=0
  let shaders=0,pipelines=0,parallel=0,first=0,full=0,poster=0
  let tier='',size='',gpu=0
  let submitted=false,done=false
  const restore:(()=>void)[]=[]
  function stop(){
    for(const reset of restore.splice(0))reset()
    done=true
  }
  function show(){
    const transfers=performance.getEntriesByName('Water transfer','measure')
      .filter(r=>r.startTime>=start).map(r=>({startTime:r.startTime,responseEnd:r.startTime+r.duration}))
    const network=networkTime([...requests(),...transfers])
    const worker=performance.getEntriesByName('Worker','measure').find(e=>e.startTime>=start)?.duration??0
    const stages={Network:network,'JS tail':js,Device:gpu,Build:cpu,Worker:worker,'TSL + WGSL':nodes,
      Shaders:modules,'Sync pipelines':sync,'Async pipelines':async,Upload:upload,Warm:warm}
    const [slowest,time]=Object.entries(stages).reduce((a,b)=>a[1]>=b[1]?a:b)
    output.textContent=[
      tier+'  '+size+'  · ms'+(start?' · switch':''),
      'Network '+ms(network)+'  JS tail ~'+ms(js),
      'Device '+ms(gpu)+'  Build '+ms(cpu),
      'Worker '+ms(worker),
      'TSL + WGSL '+ms(nodes),
      'Shaders ×'+shaders+'  '+ms(modules),
      'Sync pipelines ×'+pipelines+'  '+ms(sync),
      'Async pipelines ×'+parallel+'  '+ms(async),
      'Upload '+ms(upload)+'  Warm '+ms(warm),
      'Picture '+(ms(poster)||'…')+'  Live '+(ms(first)||'…'),
      'Full '+(ms(full)||'…'),
      'Slowest  '+slowest+' '+ms(time),
    ].join('\n')
  }
  function attach(renderer:WebGPURenderer,device:GPUDevice,level:string){
    gpu=start?0:now()-entered
    tier=level
    size=renderer.domElement.width+'×'+renderer.domElement.height
    function watch(target:object,key:string,record:(elapsed:number)=>void){
      const object=target as Record<string,(...args:unknown[])=>unknown>
      const original=object[key]
      const own=Object.hasOwn(target,key)
      if(typeof original!=='function')return
      object[key]=(...args)=>{
        const start=now()
        const result=original.apply(target,args)
        if(result instanceof Promise)result.then(()=>record(now()-start),()=>{})
        else record(now()-start)
        return result
      }
      restore.push(()=>{if(own)object[key]=original;else delete object[key]})
    }
    const backend=renderer.backend as unknown as {createNodeBuilder(...args:unknown[]):object}
    const create=backend.createNodeBuilder
    backend.createNodeBuilder=function(...args){
      const builder=create.apply(this,args)
      watch(builder,'build',t=>{nodes+=t})
      return builder
    }
    restore.push(()=>{backend.createNodeBuilder=create})
    watch(device,'createShaderModule',t=>{modules+=t;shaders++})
    for(const pipeline of ['createRenderPipeline','createComputePipeline']){
      watch(device,pipeline,t=>{sync+=t;pipelines++})
      watch(device,pipeline+'Async',t=>{async+=t;parallel++})
    }
    for(const method of ['writeTexture','writeBuffer','copyExternalImageToTexture'])
      watch(device.queue,method,t=>{upload+=t})
    show()
  }
  return {
    attach,stop,
    painted(at:number){
      poster=Math.max(0,at-start)
      if(tier)show()
    },
    build(start:number){cpu=now()-start},
    warm(start:number){if(!submitted)warm=now()-start},
    get pending(){return !submitted},
    frame(device:GPUDevice,ready:boolean){
      if(done||submitted&&!ready)return
      const initial=!submitted
      submitted=true
      if(ready)stop()
      void device.queue.onSubmittedWorkDone().then(()=>{
        if(initial)first=now()-start
        if(ready)full=now()-start
        show()
      },stop)
    },
  }
}
