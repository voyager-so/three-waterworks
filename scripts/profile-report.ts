import {oceanSettings} from '../demo/ocean-settings.js'
import {captureOptions} from './capture-options.js'
import {parsePreset} from '../demo/presets.js'

const defaults=['scene=reef&camera=orbit','scene=surf&camera=follow',
  'scene=offshore&camera=low','scene=tank&camera=orbit']

const suite1080=[
  'scene=reef&camera=follow&shoaling=1',
  'scene=surf&camera=barrel',
  'scene=offshore&camera=low&sky=sunset&waveShadows=on',
  'scene=passage&camera=follow&sky=storm',
  'scene=river&camera=follow',
  'scene=tank&camera=orbit&anisotropy=1&bounce=gpu',
]

export function profileOptions([directory,...argv]:string[]){
  if(!directory||directory.startsWith('--'))throw Error('Expected new output directory')
  const numbers={width:1280,height:720,frames:30,warmup:8,start:0,target:60}
  const seen=new Set<string>(),presets:string[]=[]
  for(let i=0;i<argv.length;i++){
    const arg=argv[i]
    if(!arg.startsWith('--')){
      presets.push(captureOptions([directory,arg]).preset)
      continue
    }
    const key=arg.slice(2)
    if(seen.has(key))throw Error('Repeated '+arg)
    seen.add(key)
    if(key==='headed'||key==='software'||key==='suite1080'||key==='cadence')continue
    if(!Object.hasOwn(numbers,key))throw Error('Unknown '+arg)
    const value=argv[++i]
    const n=value?.trim()?Number(value):NaN
    const resolution=key==='width'||key==='height'
    const lo=resolution?64:key==='start'||key==='warmup'?0:1
    const hi=resolution?8192:key==='start'?216000:key==='target'?1000:10000
    if(!Number.isSafeInteger(n)||n<lo||n>hi)throw Error('Invalid '+arg)
    numbers[key as keyof typeof numbers]=n
  }
  if(seen.has('suite1080')){
    if(seen.size!==1||presets.length)throw Error('--suite1080 uses fixed presets and timings. Supply it alone.')
    Object.assign(numbers,{width:1920,height:1080,frames:360,warmup:30})
    presets.push(...suite1080.map(preset=>captureOptions([directory,preset]).preset))
  }
  const cadence=seen.has('suite1080')||seen.has('cadence')
  return {directory,...numbers,cadence,software:seen.has('software'),headed:seen.has('headed')||(cadence&&!seen.has('software')),
    presets:presets.length?presets:defaults}
}
type Options=ReturnType<typeof profileOptions>
export type Metric='wall'|'gpu'|'cadence'
export interface Adapter {
  vendor:string;architecture:string;description:string;device?:string;isFallbackAdapter?:boolean
}
export class UnverifiedAdapter extends Error {}
export function checkDevice(adapter:Adapter,validation:boolean){
  const name=[adapter.vendor,adapter.architecture,adapter.device,adapter.description].join(' ')
  if(!validation&&(adapter.isFallbackAdapter!==false||!name.trim()||
      /swiftshader|lavapipe|llvmpipe|software|basic render|\bwarp\b/i.test(name)))
    throw new UnverifiedAdapter('Hardware adapter required. Use --software for validation only.')
}

interface Row {samples:number[];calls?:number[]}
interface Result {
  [key:string]:unknown
  scene:string;camera:string;start:number;width:number;height:number;frames:number;warmup:number
  adapter:Pick<Adapter,'vendor'|'architecture'|'description'>&{software?:boolean}
  supported?:boolean;software?:boolean;samples?:number[];timings?:Record<string,Row>
}

function stats(samples:number[],n:number){
  if(!Array.isArray(samples)||samples.length!==n||!n||!Array.from(samples).every(x=>Number.isFinite(x)&&x>=0))
    throw Error('Invalid timing samples')
  const sorted=[...samples].sort((a,b)=>a-b)
  return {n,p50:sorted[Math.ceil(.5*n)-1],p95:sorted[Math.ceil(.95*n)-1],zeros:sorted.filter(x=>x===0).length}
}

export function summarize(metric:Metric,data:Result,device:Adapter,preset:string,options:Options){
  checkDevice(device,options.software)
  const params=new URLSearchParams(preset)
  if(data.scene!==params.get('scene')||data.camera!==(params.get('camera')??'orbit'))
    throw Error('Unexpected study or camera')
  if(metric==='gpu'&&data.supported===false)throw Error('GPU timestamp-query unavailable')
  if(!Number.isFinite(data.start))throw Error('Missing scene clock')
  for(const key of ['width','height','frames','warmup'] as const)
    if(data[key]!==options[key])throw Error('Unexpected '+key)
  for(const k of ['vendor','architecture','description'] as const)
    if(data.adapter?.[k]!==device[k])throw Error('Adapter mismatch')
  if(!options.software&&(data.software||data.adapter.software))
    throw new UnverifiedAdapter('Lab detected a software adapter')
  for(const [key,value] of Object.entries(parsePreset(params))){
    const actual=data[key==='jets'?'flow':key]
    if(actual!==value)throw Error('Preset setting not applied: '+key)
  }
  for(const [key,value] of Object.entries(oceanSettings(data.scene,params))){
    if(data[key]!==value)throw Error('Preset setting not applied: '+key)
  }
  for(const key of ['anisotropy','bounce','shoaling']){
    const expected=key==='bounce'&&params.get(key)==='gpu'?'gpu':params.get(key)==='1'
    if(params.has(key)&&data[key]!==expected)throw Error('Preset setting not applied: '+key)
  }
  for(const key of ['transmission','reflections']){
    if(params.has(key)&&data[key]!== (params.get(key)==='on'))
      throw Error('Preset setting not applied: '+key)
  }
  const gpu=metric==='gpu'
  if(gpu&&data.supported!==true)throw Error('Missing GPU profile')
  const samples=gpu?data.timings?.frame?.samples:data.samples
  if(!samples)throw Error('Missing frame samples')
  const frame=stats(samples,options.frames)
  const passes=[]
  if(gpu)for(const [name,row] of Object.entries(data.timings!)){
    if(!Array.isArray(row.calls)||row.calls.length!==row.samples.length||row.calls.length>options.frames||
       !row.calls.every(n=>Number.isSafeInteger(n)&&n>=1)||name==='frame'&&row.calls.some(n=>n!==1))
      throw Error('Invalid calls for '+name)
    if(name!=='frame')passes.push({name,...stats(row.samples,row.calls.length)})
  }
  const budgetMs=1000/options.target
  let cadence
  if(metric==='cadence'){
    const tail=data.drainTailMs
    if(typeof tail!=='number'||!Number.isFinite(tail)||tail<0||frame.zeros)
      throw Error('Invalid cadence sample or drain')
    if(!options.software)cadence={
      fps:frame.n*1000/(samples.reduce((sum,t)=>sum+t,0)+tail),
      longIntervals:samples.filter(t=>t>budgetMs*1.5).length,
    }
  }
  const budget=metric==='cadence'||options.software||frame.zeros===frame.n?undefined:{
    budgetMs,over:samples.filter(x=>x>budgetMs).length,headroomP95:budgetMs-frame.p95,
  }
  // Nested render levels and compute groups may overlap the outer timer.
  // Keep every distribution. Never infer CPU time by subtraction.
  return {...frame,budget,cadence,passes:passes.sort((a,b)=>b.p95-a.p95)}
}

export interface Entry {
  preset:string;metric:Metric;device?:Adapter;result?:Result
  summary?:ReturnType<typeof summarize>;error?:string
}
export async function measureAll(options:Options,measure:(entry:Entry)=>Promise<Result>,
    checkpoint:(entries:Entry[])=>Promise<void>){
  const entries:Entry[]=[]
  let identity:string|undefined
  for(const preset of options.presets){
    let start:number|undefined
    const metrics:Metric[]=options.cadence?['cadence','wall','gpu']:['wall','gpu']
    for(const metric of metrics){
      const entry:Entry={preset,metric}
      entries.push(entry)
      let stop=false
      try{
        const result=entry.result=await measure(entry)
        if(!entry.device)throw Error('No adapter reported')
        const summary=summarize(metric,result,entry.device,preset,options)
        const d=entry.device
        const current=JSON.stringify([d.vendor,d.architecture,d.device,d.description,d.isFallbackAdapter])
        if(identity!==undefined&&identity!==current)throw Error('Adapter changed between measurements')
        identity=current
        if(start!==undefined&&start!==result.start)throw Error('Different initial scene clocks')
        start=result.start
        entry.summary=summary
      }catch(error){
        entry.error=String(error)
        stop=error instanceof UnverifiedAdapter
      }
      await checkpoint(entries)
      if(stop)return entries
    }
  }
  return entries
}
