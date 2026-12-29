import type { Runtime } from './runtime'

/** Keyboard and independent touch contacts can steer and accelerate together. */
export function bindHelm(takeOver:()=>void,restart:()=>void){
  const button=document.querySelector<HTMLButtonElement>('#drive')!
  const pad=document.querySelector<HTMLElement>('#helm')!
  const gauge=pad.querySelector('span')!
  const hint=document.querySelector<HTMLElement>('footer p')!
  const original=hint.textContent
  const keys=new Set<string>()
  const fingers=new Map<number,string>()
  let runtime:Runtime|undefined
  function synchronize(){
    const pilot=runtime?.pilot
    if(!pilot)return
    const down=(code:string)=>Number(keys.has(code)||[...fingers.values()].includes(code))
    pilot.input.throttle=down('KeyW')-down('KeyS')
    pilot.input.rudder=down('KeyA')-down('KeyD')
    for(const key of pad.querySelectorAll('button')){
      key.classList.toggle('down',!!down(key.dataset.key!))
    }
  }
  function clear(){
    keys.clear()
    fingers.clear()
    synchronize()
  }
  function toggle(){
    if(!runtime?.pilot)return
    if(runtime.pilot.pose){restart();return}
    runtime.pilot.engage(runtime.time)
    pad.hidden=false
    button.textContent='Restart route'
    hint.textContent=runtime.driving?'W forward · S reverse · A / D steer':'W throttle · S brake · A / D steer'
    takeOver()
  }
  button.onclick=()=>{button.blur();toggle()}
  const supported=new Set(['KeyW','KeyA','KeyS','KeyD'])
  window.addEventListener('keydown',e=>{
    if(!runtime?.pilot||e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return
    if(e.target instanceof HTMLElement&&e.target.closest('select,input,textarea,[contenteditable]'))return
    if(e.code==='KeyB'){
      if(!e.repeat)toggle()
    }else if(supported.has(e.code)&&runtime.pilot.pose){
      e.preventDefault()
      keys.add(e.code)
      synchronize()
    }
  })
  window.addEventListener('keyup',e=>{if(keys.delete(e.code))synchronize()})
  window.addEventListener('blur',clear)
  document.addEventListener('visibilitychange',clear)
  for(const control of pad.querySelectorAll('button')){
    control.onpointerdown=e=>{
      e.preventDefault()
      control.setPointerCapture(e.pointerId)
      fingers.set(e.pointerId,control.dataset.key!)
      synchronize()
    }
    control.onlostpointercapture=e=>{fingers.delete(e.pointerId);synchronize()}
  }
  return {
    detach(){
      clear()
      runtime=undefined
      pad.hidden=button.hidden=true
    },
    attach(next:Runtime){
      clear()
      runtime=next
      pad.hidden=true
      button.hidden=!runtime.pilot
      button.textContent=runtime.driving?'Drive':'Take helm'
      button.title=runtime.driving?'Drive or restart crossing (B)':'Take helm or restart route (B)'
      pad.setAttribute('aria-label',runtime.driving?'Driver controls':'Helm')
      pad.querySelector('[data-key=KeyS]')!.setAttribute('aria-label',runtime.driving?'Brake and reverse':'Brake')
      hint.textContent=original
    },
    display(){
      const pose=runtime?.pilot?.pose
      if(!runtime||!pose)return
      const label=pose.collision?'CONTACT':runtime.driving?(pose.speed*3.6).toFixed(1)+' KM/H':(pose.speed*1.94384).toFixed(1)+' KT'
      if(gauge.textContent!==label)gauge.textContent=label
    },
  }
}
