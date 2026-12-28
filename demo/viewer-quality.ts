import {oceanSettings} from './ocean-settings'

type Level='high'|'medium'|'low'|'minimum'

export function initialLevel(touch:boolean,cores:number,vendor:string):Level{
  if(touch||cores<=4)return 'low'
  return cores>=10&&/apple|nvidia|amd/i.test(vendor)?'high':'medium'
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
      slow=frames*1000<45*elapsed?slow+1:0
      frames=elapsed=0
      if(slow<2)return false
      reset()
      return true
    },
  }
}

export function viewerQuality(params:URLSearchParams,explore:boolean,vendor:string){
  const select=document.querySelector<HTMLSelectElement>('#quality')!
  const manual=params.has('manual')
  const tuned=['meshDensity','reflectionScale','waveShadows','reflections','transmission','medium','spectrum','coarse']
    .some(key=>params.has(key))
  const phone=matchMedia('(pointer: coarse)').matches||innerWidth<=650&&navigator.maxTouchPoints>0
  const initial=manual||tuned?'high':initialLevel(phone,navigator.hardwareConcurrency,vendor)
  const budget=frameBudget()
  let level=initial
  select.hidden=manual
  if(explore)document.querySelector('#explore .actions')!.prepend(select)
  const label=()=>{select.options[0].text='Auto · '+level}
  label()
  return {
    reset:budget.reset,
    get level(){return level},
    ratio(){
      const full=Math.min(devicePixelRatio,explore?1.25:1.75)
      return level==='high'?full:level==='medium'?Math.min(.96,full):Math.min(level==='low'?.76:.55,full)
    },
    choose(){
      level=select.value==='auto'?initial:select.value as Level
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
      if(low){
        if(['offshore','passage','rescue'].includes(id))Object.assign(water,{meshDensity:4,waveShadows:false})
        if(['reef','sunset','storm','surf','cascade'].includes(id))water.meshDensity=2
      }
      const coarse=low||import.meta.env.DEV&&params.has('coarse')
      return {
        water,reflections:!low&&params.get('reflections')!=='off',
        spacing:coarse?(id==='flume'?.21:.22):undefined,
      }
    },
  }
}
