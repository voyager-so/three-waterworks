import {join} from 'node:path'
import {oceanSettings} from '../demo/ocean-settings.js'
import {parsePreset} from '../demo/presets.js'

function integer(value:string,name:string,low:number,high:number){
  const n=Number(value)
  if(!Number.isSafeInteger(n)||n<low||n>high)throw Error('Invalid '+name)
  return n
}

export function captureOptions(argv:string[]){
  const pair=argv.at(-1)==='--pair'
  if(pair)argv=argv.slice(0,-1)
  const [directory,preset,frames='1',offset='0',rate='24',width='640',height='360']=argv
  if(!directory||!preset||argv.length>7)
    throw Error('Expected DIRECTORY "scene=id&..." [frames] [startTick] [fps] [width] [height] [--pair]')
  const params=new URLSearchParams(preset)
  const scene=params.get('scene')
  if(!scene)throw Error('Missing scene')
  if(pair){
    if(scene!=='tank'&&scene!=='flume')throw Error('--pair requires tank or flume')
    if(params.has('anisotropy'))throw Error('--pair selects both fits, omit anisotropy')
    params.set('anisotropy','1')
  }
  const parsed=parsePreset(params)
  const water=oceanSettings(scene,params)
  const seen=new Set()
  for(const [key,value] of params){
    if(seen.has(key))throw Error('Duplicate '+key)
    seen.add(key)
    if(key==='scene'||Object.hasOwn(water,key))continue
    if(key==='bounce'&&scene==='tank'&&(value==='1'||value==='0'||value==='gpu'))continue
    if(key==='shoaling'&&scene==='reef'&&(value==='1'||value==='0'))continue
    if(key==='anisotropy'&&(scene==='tank'||scene==='flume')&&(value==='1'||value==='0'))continue
    if(['transmission','reflections'].includes(key)&&['on','off'].includes(value))continue
    if(!Object.hasOwn(parsed,key)||key==='speed')throw Error('Invalid capture setting '+key)
    const normalized=parsed[key as keyof typeof parsed]
    if(typeof normalized==='number'&&normalized!==Number(value))throw Error('Out of range '+key)
  }
  const count=integer(frames,'frames',1,10000)
  const start=integer(offset,'startTick',0,216000)
  const fps=integer(rate,'fps',1,60)
  const ticks=Array.from({length:count},(_,i)=>start+Math.round(60*i/fps))
  return {directory,scene,pair,preset:params.toString(),fps,ticks,
    viewport:{width:integer(width,'width',64,8192),height:integer(height,'height',64,8192)}}
}

export function captureOutputs(options:ReturnType<typeof captureOptions>){
  const {pair,...base}=options
  if(!pair)return [base]
  const params=new URLSearchParams(base.preset)
  params.set('anisotropy','0')
  return [
    {...base,directory:join(base.directory,'ellipsoids')},
    {...base,directory:join(base.directory,'spheres'),preset:params.toString()},
  ]
}
