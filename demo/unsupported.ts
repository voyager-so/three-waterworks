import {ACESFilmicToneMapping,PerspectiveCamera,WebGLRenderer} from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {createWebGLStudy,liveWebGLStudies} from './webgl-scene'
import type {StudyID} from './studies'

import {showWaterPoster} from './water-poster'

const el=<T extends HTMLElement=HTMLElement>(selector:string)=>document.querySelector<T>(selector)!

export function presentUnsupported(canvas:HTMLCanvasElement,params:URLSearchParams,
  studies:readonly {id:StudyID;name:string}[],reason:string,allowLive:boolean){
  const state=el('#state'), preview=el<HTMLImageElement>('#preview'), panel=el('#panel')
  const menu=el<HTMLSelectElement>('#study'), settings=el('#settings'), pause=el<HTMLButtonElement>('#pause')
  const speed=el<HTMLInputElement>('#speed'), foam=el<HTMLInputElement>('#foam')
  const manual=import.meta.env.DEV&&params.has('manual')
  let current=Math.max(0,studies.findIndex(({id})=>id===params.get('scene')))
  let renderer:WebGLRenderer|undefined, controls:OrbitControls|undefined
  let view:ReturnType<typeof createWebGLStudy>|undefined
  let time=0,paused=manual,previous=performance.now()
  const camera=new PerspectiveCamera(46,1,.09,8000)

  el('#ui').classList.remove('exploring')
  el('#ui').hidden=params.has('clean')
  for(const selector of ['#quality','#explore','#helm','#drive','#launch','#restart'])el(selector).hidden=true
  for(const label of panel.querySelectorAll('label'))label.hidden=!label.contains(menu)
  panel.hidden=true
  settings.setAttribute('aria-expanded','false')
  settings.onclick=()=>{
    panel.hidden=!panel.hidden
    settings.setAttribute('aria-expanded',String(!panel.hidden))
  }
  canvas.setAttribute('aria-label','Analytic ocean. Drag to orbit and scroll to zoom.')

  function resize(){
    camera.aspect=innerWidth/Math.max(1,innerHeight)
    camera.fov=46+17*Math.max(0,1-camera.aspect)
    camera.updateProjectionMatrix()
    renderer?.setPixelRatio(Math.min(devicePixelRatio,1.5))
    renderer?.setSize(innerWidth,innerHeight,false)
    draw()
  }
  function reset(){
    if(!view||!controls)return
    controls.target.set(view.coastal?-5:0,view.coastal?.50:.55,view.coastal?-9:0)
    if(params.get('camera')==='low')
      camera.position.set(view.coastal?8:6,view.coastal?2.2:1.95,view.coastal?13:9.6)
    else if(params.get('camera')==='aerial')camera.position.set(9,22,22)
    else camera.position.set(8,view.coastal?5.6:3.8,view.coastal?15:13)
    controls.update()
    draw()
  }
  function draw(){
    if(!view||!renderer)return
    view.update(time,foam.valueAsNumber)
    renderer.render(view.scene,camera)
  }
  function updatePause(){
    pause.textContent=paused?'▷':'Ⅱ'
    pause.title=paused?'Play':'Pause'
    pause.setAttribute('aria-label',pause.title)
  }
  function toggle(){
    paused=!paused
    updatePause()
  }
  function load(index:number,record=false){
    const {id,name}=studies[current=(index+studies.length)%studies.length]
    view?.dispose()
    view=undefined
    delete canvas.dataset.ready
    delete preview.dataset.ready
    showWaterPoster(id,name)
    menu.value=id
    el('h1').textContent=name
    el('#count').textContent='WATER STUDY   /   '+String(current+1).padStart(2,'0')
    time=0
    if(allowLive&&liveWebGLStudies.has(id)){
      try{
        if(!renderer){
          const context=canvas.getContext('webgl2',{antialias:true})
          if(!context)throw Error('WebGL 2 context unavailable')
          renderer=new WebGLRenderer({canvas,context})
          renderer.toneMapping=ACESFilmicToneMapping
          controls=new OrbitControls(camera,canvas)
          controls.enablePan=false
          controls.minDistance=4
          controls.maxDistance=65
          controls.maxPolarAngle=Math.PI*.483
          controls.addEventListener('change',draw)
        }
        view=createWebGLStudy(id,params)
        canvas.hidden=false
        resize()
        reset()
      }catch(error){
        console.warn('WebGL water could not start.',error)
        view?.dispose()
        view=undefined
        allowLive=false
        reason='WebGL 2 water could not start.'
      }
    }
    const live=!!view
    canvas.hidden=!live
    preview.hidden=live
    if(live)canvas.dataset.ready='yes'
    else preview.dataset.ready='yes'
    document.body.dataset.waterBackend=live?'webgl2':'static'
    pause.hidden=!live
    el('#reset').hidden=!live
    speed.parentElement!.hidden=foam.parentElement!.hidden=!live
    el('#fps').textContent=live?'WEBGL 2':'STILL'
    el('#renderer').hidden=true
    el('#hint').textContent=live?
      'WebGL 2 ocean · Wakes and splashes unavailable. Drag to orbit.':
      liveWebGLStudies.has(id)?'Still preview · A live renderer is unavailable.':
        'Still preview · This study needs WebGPU.'
    el('#hint').title=reason
    el('#compatibility').textContent=reason
    el('#compatibility').hidden=false
    state.hidden=true
    if(record&&location.protocol!=='file:'){
      params.set('scene',id)
      history.replaceState(null,'','?'+params+location.hash)
    }
  }
  menu.onchange=()=>load(menu.selectedIndex,true)
  el('#prev').onclick=()=>load(current-1,true)
  el('#next').onclick=()=>load(current+1,true)
  el('#reset').onclick=reset
  pause.onclick=toggle
  foam.oninput=draw
  window.addEventListener('resize',resize)
  window.addEventListener('keydown',e=>{
    if(e.target!==document.body)return
    if(params.get('embed')!=='1'&&e.code==='ArrowLeft')load(current-1,true)
    if(params.get('embed')!=='1'&&e.code==='ArrowRight')load(current+1,true)
    if(view&&e.code==='Space'){e.preventDefault();toggle()}
    if(e.code==='KeyH')el('#ui').hidden=!el('#ui').hidden
  })
  canvas.addEventListener('webglcontextlost',()=>{
    allowLive=false
    reason='The WebGL 2 context was lost.'
    load(current)
  })
  if(import.meta.env.DEV)Object.assign(window,{lab:{
    get renderer(){return renderer},
    capture(n:number){
      if(!manual||!Number.isSafeInteger(n)||n<0)throw Error('Expected an idle manual capture and nonnegative tick count')
      time+=n/60
      draw()
    },
  }})
  function loop(now:number){
    if(view&&!paused){
      time+=Math.min(.05,Math.max(0,(now-previous)*.001))*speed.valueAsNumber
      draw()
    }
    previous=now
    requestAnimationFrame(loop)
  }
  load(current)
  updatePause()
  if(!manual)requestAnimationFrame(loop)
}
