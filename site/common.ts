import {initialLevel} from '../demo/viewer-quality'
import type {Quality,Tier} from './play/settings'
import './style.css'

export const base=import.meta.env.BASE_URL
export const github='https://github.com/voyager-so/three-waterworks'
export const el=<T extends HTMLElement=HTMLElement>(selector:string)=>document.querySelector<T>(selector)!
const wave='<svg width="35" height="28" viewBox="0 0 35 28" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M1 11Q9 11 15 5T34 5M1 18Q9 18 15 12T34 12M1 25Q9 25 15 19T34 19"/></svg>'
el('header').innerHTML=`<a class="brand" aria-label="Three Waterworks home" href="${base}">${wave}<span>Three Waterworks</span></a>
<nav><a href="${base}play/">Play</a><a href="${base}#explore">Explore</a><a href="${base}learn/">Learn</a>
<a href="${github}">GitHub ↗</a></nav>`
for(const a of document.querySelectorAll('nav a')){
  if((a as HTMLAnchorElement).href===location.origin+location.pathname)a.setAttribute('aria-current','page')
}
export async function copy(text:string){
  try{
    await navigator.clipboard.writeText(text)
    const toast=el('#toast')
    toast.hidden=false
    clearTimeout(timer)
    timer=window.setTimeout(()=>toast.hidden=true,1800)
  }catch{
    const dialog=el<HTMLDialogElement>('dialog')
    dialog.showModal()
    const area=el<HTMLTextAreaElement>('dialog textarea')
    area.value=text
    area.select()
  }
}
let timer=0
document.body.insertAdjacentHTML('beforeend',`<div id="toast" role="status" hidden>Copied</div>
<dialog><form method="dialog"><label>Copy manually<textarea readonly></textarea></label><button>Close</button></form></dialog>`)

const motion=matchMedia('(prefers-reduced-motion: reduce)')
function startTier(vendor:string):Tier{
  const phone=matchMedia('(pointer: coarse)').matches||innerWidth<650&&navigator.maxTouchPoints>0
  if(innerWidth<650&&!phone)return 'low'
  const level=initialLevel(phone,navigator.hardwareConcurrency,vendor,navigator.userAgent)
  return level==='minimum'?'low':level
}

export function stage(){
  const box=el('.stage')
  box.insertAdjacentHTML('beforeend',`<div class="transport">
    <span id="status" role="status"></span>
    <select id="quality" aria-label="Render quality"><option value="auto">Auto</option>
    <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
    <button id="pause"></button></div>`)
  const status=el('#status'),pause=el<HTMLButtonElement>('#pause'),select=el<HTMLSelectElement>('#quality')
  let visible=false,paused=motion.matches,failed=false,ready=false
  let first:Promise<void>|undefined
  let vendor='',tier=startTier(vendor),since=0,frames=0,measured=false
  const view={
    box,
    get ready(){return ready},
    get tier(){return tier},
    get quality(){return select.value as Quality},
    get onscreen(){return visible&&!document.hidden&&!failed},
    get running(){return this.onscreen&&!paused},
    get failed(){return failed},
    change:()=>{},
    visibility:()=>{},
    adapter(name:string){
      if(!box.classList.contains('hero'))return
      vendor=name
      if(view.quality==='auto')view.qualityTo('auto')
    },
    qualityTo(value:Quality){
      select.value=value
      tier=value==='auto'?startTier(vendor):value
      measured=false
      since=0
      label()
    },
    measure(){
      since=0
      measured=false
    },
    loading(){
      first=undefined
      ready=false
      view.measure()
      box.classList.remove('ready')
      label()
    },
    frame(device:GPUDevice){
      if(failed)return
      if(!ready){
        // Keep the poster through GPU compilation. A different example may
        // have taken over by the time the first submitted draw completes.
        if(first)return
        const submitted=first=device.queue.onSubmittedWorkDone()
        void submitted.then(()=>{
          if(failed||submitted!==first)return
          ready=true
          box.classList.add('ready')
          label()
        },error=>{if(submitted===first)view.fail(error)})
        return
      }
      const now=performance.now()
      if(select.value!=='auto'||!view.running||measured||tier==='low')return
      if(!since){since=now;frames=0;return}
      frames++
      const elapsed=now-since
      if(elapsed>=2500){
        // Recheck high after the opening crest reaches full speed.
        measured=tier!=='high'
        since=0
        if(frames*1000/elapsed<45){
          tier=tier==='high'?'medium':'low'
          label()
          view.change()
        }
      }
    },
    fail(error:unknown){
      if(failed)return
      failed=true
      box.classList.remove('ready')
      box.classList.add('fallback')
      select.hidden=pause.hidden=true
      status.textContent='Still preview · Live water needs a working WebGPU device.'
      view.visibility()
      if(error)console.warn('Water preview unavailable',error)
    },
  }
  function label(){
    if(failed)return
    pause.setAttribute('aria-label',paused?'Play animation':'Pause animation')
    pause.textContent=paused?'▶':'Ⅱ'
    select.options[0].text='Auto · '+tier
    status.textContent=paused?'Paused':ready?'Live':'Loading'
  }
  function sync(){
    since=0
    label()
    view.visibility()
  }
  pause.onclick=()=>{paused=!paused;sync()}
  select.onchange=()=>{view.qualityTo(view.quality);view.change()}
  motion.onchange=()=>{paused=motion.matches;sync()}
  document.addEventListener('visibilitychange',sync)
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()}).observe(box)
  label()
  if(!navigator.gpu)view.fail(null)
  return view
}
export type Stage=ReturnType<typeof stage>

// Keep the renderer bundle off the critical path for still-only visitors.
export function startWhenVisible(stage:Stage,start:()=>Promise<void>){
  stage.visibility=()=>{
    if(!stage.running)return
    stage.visibility=()=>{}
    void start().catch(stage.fail)
  }
}
