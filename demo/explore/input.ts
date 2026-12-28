import type {Destination} from './course'

const clamp=(v:number)=>Math.max(-1,Math.min(1,v))

export function stick(x:number,y:number){
  const r=Math.hypot(x,y)
  const scale=r>.14?Math.min(1,(r-.14)/.86)/r:0
  return {x:x*scale,y:y*scale}
}
export function movement(keys:ReadonlySet<string>,touch:{x:number,y:number},pad?:Gamepad){
  const down=(a:string,b:string)=>Number(keys.has(a)||keys.has(b))
  const axes=pad?.axes??[]
  const move=stick(axes[0]||0,axes[1]||0),look=stick(axes[2]||0,axes[3]||0)
  return {
    forward:clamp(down('KeyW','ArrowUp')-down('KeyS','ArrowDown')-touch.y-move.y),
    left:clamp(down('KeyA','ArrowLeft')-down('KeyD','ArrowRight')-touch.x-move.x),
    run:!!(down('ShiftLeft','ShiftRight')||Math.hypot(touch.x,touch.y)>.9||pad?.buttons[0]?.pressed),
    yaw:-look.x*.046,pitch:-look.y*.029,
  }
}
export type Input=ReturnType<typeof movement>&{looking:boolean}

export function showControls(explore:Destination,canvas:HTMLCanvasElement){
  const el=(css:string)=>document.querySelector<HTMLElement>(css)!
  el('#ui').classList.add('exploring')
  el('.stats').hidden=el('footer').hidden=true
  el('#explore').hidden=false
  const touch=navigator.maxTouchPoints>0||matchMedia('(any-pointer: coarse)').matches
  el('#stick').hidden=!touch
  const action={coast:'Walk the beach',race:'Drive the race boat',night:'Paddle the kayak',sail:'Sail the sloop',rescue:'Drive the cutter'}[explore]
  const motion=explore==='coast'?'WASD or arrows · Shift to run':
    (explore==='night'?'W / S paddle':explore==='sail'?'W boost · S brake':'W throttle · S brake')+' · A / D steer'
  const guide=touch?'Left stick to move · Drag to look':motion+' · Drag to look'
  el('#instructions strong').textContent=action
  el('#instructions span').textContent=guide
  el('#shortcuts').hidden=touch
  canvas.setAttribute('aria-label',action+'. '+guide)
}

export function bindInput(canvas:HTMLCanvasElement,reset:()=>void,exit:()=>void){
  const ui=document.querySelector<HTMLElement>('#ui')!
  const hint=document.querySelector<HTMLElement>('#instructions')!
  const pad=document.querySelector<HTMLElement>('#stick')!
  const knob=pad.firstElementChild as HTMLElement
  const keys=new Set<string>()
  const drive=['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','ShiftLeft','ShiftRight']
  let thumb:number|undefined,drag:number|undefined
  let x=0,y=0,yaw=0,pitch=0,touch=stick(0,0)
  function center(){
    thumb=undefined
    touch=stick(0,0)
    knob.style.transform=''
  }
  function clear(){
    keys.clear()
    drag=undefined
    yaw=pitch=0
    center()
  }
  function restart(){
    clear()
    hint.classList.remove('faded')
    reset()
  }
  document.querySelector<HTMLButtonElement>('#leave')!.onclick=exit
  document.querySelector<HTMLButtonElement>('#again')!.onclick=restart
  window.addEventListener('keydown',e=>{
    if(e.target instanceof HTMLSelectElement&&e.code.startsWith('Arrow'))return
    if(e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return
    if(drive.includes(e.code)){
      e.preventDefault()
      keys.add(e.code)
    }else if(!e.repeat){
      if(e.code==='KeyR')restart()
      if(e.code==='Escape')exit()
      if(e.code==='KeyH')ui.hidden=!ui.hidden
    }
  })
  window.addEventListener('keyup',e=>keys.delete(e.code))
  window.addEventListener('blur',clear)
  document.addEventListener('visibilitychange',clear)

  function steer(e:PointerEvent){
    if(e.pointerId!==thumb)return
    const rect=pad.getBoundingClientRect()
    touch=stick((e.clientX-rect.left-rect.width/2)/45,(e.clientY-rect.top-rect.height/2)/45)
    knob.style.transform='translate('+touch.x*40+'px,'+touch.y*40+'px)'
  }
  pad.onpointerdown=e=>{
    if(thumb!==undefined)return
    thumb=e.pointerId
    pad.setPointerCapture(e.pointerId)
    steer(e)
  }
  pad.onpointermove=steer
  pad.onlostpointercapture=e=>{if(e.pointerId===thumb)center()}
  canvas.onpointerdown=e=>{
    if(drag!==undefined||e.button!==0)return
    drag=e.pointerId
    canvas.setPointerCapture(drag)
    x=e.clientX;y=e.clientY
  }
  canvas.onpointermove=e=>{
    if(e.pointerId!==drag)return
    const scale=Math.PI/Math.min(690,innerWidth*.78)
    yaw-=(e.clientX-x)*scale
    pitch-=(e.clientY-y)*Math.min(.005,scale)
    x=e.clientX;y=e.clientY
  }
  canvas.onlostpointercapture=e=>{if(e.pointerId===drag)drag=undefined}

  let gamepad=false
  window.addEventListener('gamepadconnected',()=>gamepad=true)
  return function sample():Input{
    const controller=gamepad&&document.hasFocus()?navigator.getGamepads().find(p=>p?.mapping==='standard'):undefined
    const input=movement(keys,touch,controller??undefined)
    input.yaw+=yaw
    input.pitch+=pitch
    yaw=pitch=0
    const looking=!!(input.yaw||input.pitch||drag!==undefined)
    if(looking||input.forward||input.left)hint.classList.add('faded')
    return {...input,looking}
  }
}
