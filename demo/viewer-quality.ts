import {oceanSettings} from './ocean-settings'

type Level='high'|'medium'|'low'|'minimum'

export function initialLevel(touch:boolean,cores:number,vendor:string,agent=''):Level{
  // Every iPhone with WebGPU is recent enough to try high. Other touch
  // devices start at medium. Safari reports at most four cores, so don't
  // read the count. The frame budget steps slower devices down.
  if(touch)return /iPhone/.test(agent)?'high':'medium'
  if(cores<=4)return 'low'
  return cores>=10&&/apple|nvidia|amd/i.test(vendor)?'high':'medium'
}

// Leave small viewports at the original caps. On a large display, reserve
// more of the frame for simulation and offscreen passes as resolution grows.
export function tierRatio(level:Level,full:number,width:number,height:number){
  if(level==='high')return full
  const scale=Math.max(1,Math.sqrt(1920*1080/Math.max(1,width*height)))
  if(level==='medium')return Math.min(full,.96,.70*scale)
  if(level==='low')return Math.min(full,.76,.50*scale)
  return Math.min(full,.55,.39*scale)
}

// Ignore startup and isolated long frames. Require two consecutive slow
// windows, then only move down until the visitor explicitly resets Auto.
export function frameBudget(){
  let start=0,last=0,elapsed=0,frames=0,slow=0
  function reset(){start=last=elapsed=frames=slow=0}
  return {
    reset,
    sample(now:number){
      if(!start)start=now
      if(now-start<750)return false
      if(last){
        elapsed+=Math.min(100,now-last)
        frames++
      }
      last=now
      if(elapsed<1350)return false
      // A 50 Hz display can't show more than 50 frames. Stay below that rate,
      // since Auto never steps back up by itself.
      slow=frames*1000<48*elapsed?slow+1:0
      frames=elapsed=0
      if(slow<2)return false
      reset()
      return true
    },
  }
}

// Only a many-core desktop needs the adapter vendor to resolve Auto.
export function startupQuality(params:URLSearchParams,vendor?:string){
  const manual=params.has('manual')
  const tuned=['meshDensity','reflectionScale','waveShadows','reflections','transmission','medium','spectrum','coarse']
    .some(key=>params.has(key))
  const phone=matchMedia('(pointer: coarse)').matches||innerWidth<=650&&navigator.maxTouchPoints>0
  const cores=navigator.hardwareConcurrency
  const initial=manual||tuned?'high':initialLevel(phone,cores,vendor??'',navigator.userAgent)
  const known=manual||tuned||phone||cores<10||vendor!==undefined
  const requested=params.get('quality')
  const explicit=requested==='high'||requested==='medium'||requested==='low'?requested:undefined
  return {manual,tuned,initial,explicit,level:explicit??(known?initial:undefined)}
}

export function viewerQuality(params:URLSearchParams,explore:boolean,vendor:string){
  const select=document.querySelector<HTMLSelectElement>('#quality')!
  const {manual,tuned,initial,explicit}=startupQuality(params,vendor)
  const budget=frameBudget()
  let level=explicit??initial
  if(explicit)select.value=explicit
  select.hidden=manual
  if(explore)document.querySelector('#explore .actions')!.prepend(select)
  const label=()=>{select.options[0].text='Auto · '+level}
  label()
  return {
    reset:budget.reset,
    get level(){return level},
    ratio(){
      const full=Math.min(devicePixelRatio,explore?1.25:1.75)
      return tierRatio(level,full,innerWidth,innerHeight)
    },
    choose(){
      level=select.value==='auto'?initial:select.value as Level
      if(select.value==='auto')params.delete('quality')
      else params.set('quality',level)
      budget.reset()
      label()
    },
    slower(now:number){
      if(manual||tuned||level==='minimum'||select.value!=='auto'||!budget.sample(now))return false
      level=level==='high'?'medium':level==='medium'?'low':'minimum'
      label()
      return true
    },
    options(id:string){
      const low=(level==='low'||level==='minimum')&&!tuned
      const water=oceanSettings(id,params)
      const medium=level==='medium'&&!tuned
      if(low||medium){
        if(['offshore','passage','rescue'].includes(id)){
          water.meshDensity=low?2:4
          water.waveShadows=false
          water.spectrumSize=128
        }
        if(['reef','sunset','storm','surf','cascade'].includes(id))water.meshDensity=low?2:3
      }
      // Keep the bed visible through shallow water at medium. On low
      // use the river shader's fallback without a viewport copy.
      const river=['river','beacon','ford','flood','tide'].includes(id)
      const mirror=!low&&!(medium&&(river||id==='ice'||id==='dive'))
      const coarse=low||import.meta.env.DEV&&params.has('coarse')
      return {
        water,reflections:mirror&&params.get('reflections')!=='off',
        transmission:!(low&&river)&&params.get('transmission')!=='off',
        spacing:coarse?(id==='flume'?.21:.22):medium&&['tank','flume','ballast'].includes(id)?.15:undefined,
      }
    },
  }
}
