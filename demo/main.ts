import {collectDetails,coverWater} from './preload'
import {startAssets,assetsReady,finishAssets} from './first-assets'
import {prepare} from './prepare'
import {loadTiming} from './load-timing'
import {createFinish} from './finish'
import {viewerQuality} from './viewer-quality'
import {flumeLayouts} from './flume-plan'
import { bindGrab } from './tank-controls'
import { stepCapture } from './step-capture'
import { parsePreset, recordPreset } from './presets'
import {destination} from './explore/course'
import {bindInput,showControls} from './explore/input'
import {createExplorer} from './explore/view'
import { bindHelm } from './helm-controls'
import {
  ACESFilmicToneMapping, PerspectiveCamera, Raycaster, Scene, Vector2, Vector3, WebGPURenderer,
} from 'three/webgpu'
import { createRig } from './cameras'
import { pickSurface } from './pick'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { SkyStyle } from '../src'
import { BREAKER_PERIOD, breakerProfile } from '../src/breaker-profile'
import type {Runtime} from './runtime'
import {assemble,loadRuntime,type Builders} from './load-runtime'
import { studies } from './catalog'
import type {WaterCapabilities} from '../src/webgl/capabilities'
import {posterTime,showWaterPoster,revealWater} from './water-poster'

const el=<T extends HTMLElement=HTMLElement>(css:string)=>document.querySelector<T>(css)!
const state=el('#state'), canvas=el<HTMLCanvasElement>('canvas')
const params=new URLSearchParams(location.search)
let timing:ReturnType<typeof loadTiming>|undefined
const initialStudy=params.get('scene')??'coast'
const explore=destination(initialStudy,params.get('mode'))
const embed=params.get('embed')==='1'
if(embed){
  el('.brand').hidden=el('#prev').hidden=el('#next').hidden=true
}
const shoaling=el<HTMLInputElement>('#shoaling')
shoaling.checked=params.get('shoaling')==='1'
const launch=el<HTMLButtonElement>('#launch')
const experiment=el<HTMLSelectElement>('#experiment')
const fit=el<HTMLSelectElement>('#fit')
experiment.value=params.get('bounce')==='gpu'?'gpu':params.get('bounce')==='1'?'drop':'dam'
const menu=el<HTMLSelectElement>('#study')
for(const {id,name} of studies)menu.add(new Option(name,id))
let current=0
const cameraMode=el<HTMLSelectElement>('#camera')
const pause=el('#pause'), panel=el('#panel')
const wake=el<HTMLInputElement>('#wake'), spray=el<HTMLInputElement>('#spray')
const sky=el<HTMLSelectElement>('#sky')
const rain=el<HTMLInputElement>('#rain'), lightning=el<HTMLInputElement>('#lightning')
const flow=el<HTMLInputElement>('#flow')
const jets=el<HTMLInputElement>('#jets')
const discharge=()=>studies[current].controls.jets?jets.valueAsNumber:flow.valueAsNumber
const speed=el<HTMLInputElement>('#speed')
const foamControl=el<HTMLInputElement>('#foam')
const glow=el<HTMLInputElement>('#glow')
const initialPreset=parsePreset(params)
const layout=el<HTMLSelectElement>('#layout')
for(const v of flumeLayouts)layout.add(new Option(v.label,v.id))
if(initialPreset.layout)layout.value=initialPreset.layout
const selectedLayout=()=>flumeLayouts[layout.selectedIndex].id
for(const control of [jets,flow,rain,speed,foamControl,glow]){
  const v=initialPreset[control.id as 'jets'|'flow'|'rain'|'speed'|'foam'|'glow']
  if(v!==undefined)control.valueAsNumber=v
}
for(const control of [spray,wake,lightning]){
  const v=initialPreset[control.id as 'spray'|'wake'|'lightning']
  if(v!==undefined)control.checked=v
}
if(initialPreset.sky)sky.value=initialPreset.sky
function saveSettings(){
  if(unsupported||location.protocol==='file:')return
  const {id,controls}=studies[current]
  if(id==='tank'&&experiment.value==='gpu')params.set('bounce','gpu')
  else if(id==='tank'&&experiment.value==='drop')params.set('bounce','1')
  else params.delete('bounce')
  if((id==='tank'||id==='flume')&&fit.value==='sheet')params.set('anisotropy','1')
  else if(id==='flume'||id==='tank')params.set('anisotropy','0')
  else params.delete('anisotropy')
  if(id==='reef'&&shoaling.checked)params.set('shoaling','1')
  else params.delete('shoaling')
  recordPreset(params,id,{
    glow:id==='night'?glow.valueAsNumber:undefined,
    layout:id==='flume'?selectedLayout():undefined,
    camera:cameraMode.value,speed:speed.valueAsNumber,foam:foamControl.valueAsNumber,
    spray:spray.checked,wake:controls.wake?wake.checked:undefined,
    phase:controls.phase?el<HTMLInputElement>('#phase').valueAsNumber:undefined,
    sky:controls.sky?sky.value:undefined,flow:controls.flow||(experiment.value!=='dam'&&id==='tank')?flow.valueAsNumber:undefined,
    rain:controls.rain?rain.valueAsNumber:undefined,jets:controls.jets?jets.valueAsNumber:undefined,
    lightning:controls.rain?lightning.checked:undefined,
  })
  history.replaceState(null,'','?'+params+location.hash)
}
function fail(error:unknown){
  console.error(error)
  state.hidden=false
  state.textContent='Could not start water. '+String(error)
}
let unsupported=false
let releaseWebGPU:(()=>void)|undefined
async function fallback(reason:string,allowLive=true){
  if(unsupported)return
  unsupported=true
  const study=studies.find(s=>s.id===(params.get('scene')??initialStudy))??studies[0]
  showWaterPoster(study.id,study.name)
  canvas.hidden=true
  try{releaseWebGPU?.()}
  catch(error){console.warn('Could not release the WebGPU study.',error)}
  releaseWebGPU=undefined
  // A canvas that has already acquired a WebGPU context cannot acquire GL.
  const substitute=canvas.cloneNode() as HTMLCanvasElement
  canvas.replaceWith(substitute)
  delete substitute.dataset.ready
  const {presentUnsupported}=await import('./unsupported')
  presentUnsupported(substitute,params,studies,reason,allowLive)
}
async function init(modules?:Builders,prepared?:Promise<void>){
  state.textContent='Starting WebGPU…'
  const renderer=new WebGPURenderer({canvas,antialias:true,powerPreference:'high-performance'})
  renderer.toneMapping=ACESFilmicToneMapping
  await renderer.init()
  if(!('isWebGPUBackend' in renderer.backend)){
    renderer.dispose()
    await fallback('A core WebGPU renderer could not start.')
    return
  }
  const gpu=(renderer.backend as unknown as {device:GPUDevice}).device
  if(!gpu.features.has('core-features-and-limits')){
    renderer.dispose()
    await fallback('The WebGPU renderer received a compatibility-only device.')
    return
  }
  gpu.addEventListener('uncapturederror',ev=>{
    if(unsupported)return
    console.error(ev.error.message)
    void fallback('The WebGPU renderer encountered an error.').catch(fail)
  })
  renderer.onDeviceLost=()=>{void fallback('The WebGPU device was lost.').catch(fail)}
  if(explore)showControls(explore,canvas)
  const scene=new Scene(), camera=new PerspectiveCamera(46,1,.1,1100)
  // Keep the requested orbit independent of camera collision correction.
  const orbit=camera.clone()
  const controls=new OrbitControls(orbit,canvas)
  let dirty=true
  const invalidate=()=>{dirty=true}
  controls.addEventListener('change',invalidate)
  panel.addEventListener('input',invalidate)
  panel.addEventListener('change',invalidate)
  const quality=viewerQuality(params,!!explore,gpu.adapterInfo?.vendor??'')
  const finish=createFinish(renderer)
  const rig=createRig(camera,orbit,controls)
  function reset(){
    invalidate()
    cameraMode.value='orbit'
    rig.reset(studies[current].id,selectedLayout())
  }
  function resize(){
    if(unsupported)return
    invalidate()
    if(explore){
      camera.aspect=innerWidth/Math.max(1,innerHeight)
      camera.fov=(explore==='coast'?64:50)+Math.max(0,1-camera.aspect)*31
      camera.updateProjectionMatrix()
    }else rig.resize(studies[current].id,innerWidth,innerHeight)
    renderer.setPixelRatio(quality.ratio())
    renderer.setSize(innerWidth,innerHeight,false)
  }
  resize()
  window.addEventListener('resize',resize)
  timing?.attach(renderer,gpu,quality.level)
  let active=false,ready=false
  let opening:Promise<unknown>|undefined,applyDetail:(()=>void)|undefined
  let detailFrame:(()=>void)|undefined
  let cover:HTMLCanvasElement|undefined
  let runtime:Runtime, detachGrab:(()=>void)|undefined
  releaseWebGPU=()=>{
    window.removeEventListener('resize',resize)
    controls.dispose()
    release()
    finish.dispose()
    renderer.dispose()
  }
  const manual=import.meta.env.DEV && params.has('manual')
  const first=Math.max(0,studies.findIndex(s=>s.id===initialStudy))
  const high=(id:string)=>quality.level==='high'&&quality.options(id).spacing===undefined
  let builders=modules??await loadRuntime(studies[first].id,high(studies[first].id))
  if(unsupported)return
  let changing=false,serial=0,target=first
  function release(){
    if(!active)return
    active=false
    detailFrame?.()
    detailFrame=undefined
    cover?.remove()
    cover=undefined
    applyDetail?.()
    applyDetail=undefined
    detachGrab?.()
    detachGrab=undefined
    helm?.detach()
    timing?.stop()
    runtime.dispose()
  }
  let stopped=manual
  let phaseOffset=0
  const phase=el<HTMLInputElement>('#phase')
  phase.oninput=()=>{
    if(changing)return
    if(!stopped)toggle()
    // Seek the crest, airborne effects and swash only. Preserve interactive impulses.
    phaseOffset+=(phase.valueAsNumber-breakerProfile(0,runtime.time+phaseOffset).phase)*BREAKER_PERIOD
    draw()
  }
  function toggle(){
    invalidate()
    stopped=!stopped
    pause.textContent=stopped?'▷':'Ⅱ'
    pause.title=stopped?'Play':'Pause'
    pause.setAttribute('aria-label',pause.title)
  }
  if(manual){stopped=false;toggle()}
  let explorer:ReturnType<typeof createExplorer>|undefined
  const sample=explore?bindInput(canvas,()=>{
    change(current)
  },()=>{
    const home=new URL('../',location.href)
    if(!embed&&location.pathname.endsWith('/scenes/')&&document.referrer===home.href){
      location.replace(home.href+'#explore')
      return
    }
    params.delete('mode')
    location.replace('?'+params+location.hash)
  }):undefined
  const helm=explore?undefined:bindHelm(()=>{
    panel.hidden=true
    el('#settings').setAttribute('aria-expanded','false')
    cameraMode.value='follow'
    saveSettings()
    invalidate()
    if(manual)draw()
  },()=>change(current))
  function gateLabel(){
    if(studies[current].id==='flood'){
      flow.parentElement!.firstChild!.textContent='Gate '+Math.round(80*(flow.valueAsNumber-.25))+'%'
    }
  }
  flow.addEventListener('input',gateLabel)
  // Never throw away a visitor's interactions for a cheaper simulation.
  let interacted=false
  const interact=()=>{interacted=true}
  for(const event of ['pointerdown','wheel','keydown'])window.addEventListener(event,interact,true)
  function load(index:number,mode='orbit'){
    interacted=false
    const previous=studies[current]?.id
    current=(index+studies.length)%studies.length
    const {id,name,follow,controls:available}=studies[current]
    // Open on the ray crossing the sun and the launch between the piers.
    // Seek only the actors. A camera cut keeps their current positions.
    phaseOffset=mode!=='orbit'?0:id==='dive'?2.5:id==='port'?24:0
    phase.valueAsNumber=breakerProfile(0,0).phase
    el('#phase-row').hidden=!available.phase
    menu.value=id
    cameraMode.querySelector('[value="deckside"]')?.remove()
    if(id==='galleon')cameraMode.add(new Option('Alongside bow','deckside'))
    cameraMode.options[3].textContent=id==='galleon'?'On deck':id==='dive'?'Coral shelf':'Waterline'
    cameraMode.options[6].textContent=params.get('split')==='swim'?'Surface swim':'Trawler waterline'
    cameraMode.options[1].textContent=follow
    jets.parentElement!.hidden=!available.jets
    cameraMode.options[4].hidden=!available.jets
    cameraMode.options[5].hidden=id!=='surf'
    cameraMode.options[6].hidden=cameraMode.options[7].hidden=id!=='dive'
    shoaling.parentElement!.hidden=id!=='reef'
    experiment.parentElement!.hidden=id!=='tank'
    if(!runtime||previous!==id){
      const sheet=id==='flume'||(id==='tank'&&quality.level==='high')
      const override=runtime?null:params.get('anisotropy')
      fit.value=(override??(sheet?'1':'0'))==='1'?'sheet':'round'
    }
    fit.parentElement!.hidden=id!=='tank'&&id!=='flume'
    const game=id==='tank'&&experiment.value!=='dam'
    launch.hidden=!game
    flow.parentElement!.hidden=!available.flow&&!game
    flow.parentElement!.firstChild!.textContent=game?'Launch power':id==='sail'?'Wind speed':id==='ford'?'Drive speed':id==='flood'?'Floodgate':id==='airlift'?'Descent':id==='ballast'?'Ship motion':id==='tide'||id==='beacon'?'Swell':'Discharge'
    gateLabel()
    rain.parentElement!.hidden=lightning.parentElement!.hidden=!available.rain
    layout.parentElement!.hidden=id!=='flume'
    sky.parentElement!.hidden=!available.sky
    wake.parentElement!.firstChild!.textContent=id==='night'?'Hull and paddles':id==='ford'?'Vehicle drag':id==='airlift'?'Rotor wash':'Boat wake'
    wake.parentElement!.hidden=!available.wake
    glow.parentElement!.hidden=id!=='night'
    foamControl.parentElement!.hidden=spray.parentElement!.hidden=id==='flume'||id==='tank'||id==='ballast'
    el('#restart').hidden=id!=='flume'&&id!=='tank'&&id!=='ballast'&&id!=='flood'&&id!=='beacon'&&id!=='ford'
    el('#restart').textContent=game?'Repeat drop':id==='flume'?'Restart surge':id==='ford'?'Restart crossing':id==='beacon'?'Restart storm':id==='flood'?'Drain and restart':id==='ballast'?'Reset ballast':'Restart dam break'
    release()
    quality.reset()
    const {water,spacing,reflections,transmission}=quality.options(id)
    if(available.sky)water.storm=sky.value==='storm'&&quality.level==='high'
    if(!manual)state.textContent='Building '+name+'…'
    const build=timing?performance.now():0
    const buildScene=()=>assemble(builders,scene,id,transmission,reflections,{
      highQuality:quality.level==='high',
      hullContact:quality.level==='high'&&!(import.meta.env.DEV&&params.get('contact')==='off'),
      explore:!!explore,
      spacing,
      flow:discharge(),layout:selectedLayout(),anisotropy:fit.value==='sheet',bounce:game&&experiment.value==='gpu'?'gpu':game,
      water,shoaling:id==='reef'&&shoaling.checked,
    })
    const {result,jobs,first:inputs}=manual?{result:buildScene(),jobs:[],first:undefined}:collectDetails(buildScene)
    runtime=result
    active=true
    timing?.build(build)
    opening=inputs
    ready=!runtime.ready&&!jobs.length
    const loaded=runtime
    // Decode in parallel with the opening. If the poster still covers the
    // water we can commit directly, otherwise swap under a canvas fade.
    const detail=jobs.length?new Promise<void>(resolve=>{
      void inputs!.catch(()=>{}).then(()=>Promise.all(jobs)).then(updates=>{
        const apply=()=>{
          for(const update of updates)update()
          resolve()
        }
        const poster=el('#preview')
        if(runtime!==loaded||!active||(!poster.hidden&&!poster.classList.contains('fading'))){
          apply()
          return
        }
        applyDetail=apply
        invalidate()
      })
    }):undefined
    if(ready&&!manual)finishAssets(id)
    if(!ready)Promise.all([loaded.ready,detail]).then(()=>{
      if(runtime!==loaded||!active)return
      ready=true
      if(!manual)finishAssets(id)
      if(!manual&&canvas.dataset.ready&&!cover)state.hidden=true
      invalidate()
      // A manual caller may own the renderer across an async readback.
      if(manual&&canvas.dataset.ready&&!renderer.getRenderTarget())draw()
    },error=>{if(runtime===loaded&&active)fail(error)})
    detachGrab=runtime.grab?bindGrab(canvas,camera,runtime.grab):undefined
    helm?.attach(runtime)
    if(explore)explorer=createExplorer(explore,runtime)
    runtime.rain?.setIntensity(rain.valueAsNumber)
    runtime.rain?.setLightning(lightning.checked)
    el('h1').textContent=game?(experiment.value==='gpu'?'GPU ball drop':'Ball drop'):name
    el('#hint').textContent=id==='night'?'Tap the water to light up the plankton':id==='flume'?'Drag to orbit · Change the obstacle in Controls to repeat the surge':id==='flood'?'G opens or closes the gate · Tap floodwater to splash':id==='ballast'?'Drag to orbit · Adjust ship motion in Controls':id==='tank'?'Drag the sphere to displace water · Drag elsewhere to orbit':id==='ice'?'Drag to orbit · Tap a floe to split it':'Drag to orbit · Scroll to zoom · Tap water to splash'
    if(explore)controls.enabled=false
    else{
      rig.resize(id,innerWidth,innerHeight)
      reset()
      if(id==='galleon'||id==='storm'||id==='ford'||id==='sail')cameraMode.value='follow'
    }
    el('#count').textContent='WATER STUDY   /   '+String(current+1).padStart(2,'0')
  }
  if(prepared){
    state.textContent='Preparing scene…'
    await prepared
    if(unsupported)return
  }
  if(!manual){
    startAssets(studies[first].id,quality.level==='high')
    await assetsReady()
  }
  load(first,initialPreset.camera)
  function rebuildQuality(){
    change(target,cameraMode.value)
  }
  el('#quality').onchange=()=>{
    quality.choose()
    resize()
    rebuildQuality()
  }
  document.addEventListener('visibilitychange',quality.reset)
  if(initialPreset.camera)cameraMode.value=initialPreset.camera
  if(initialPreset.phase!==undefined){
    phase.valueAsNumber=initialPreset.phase
    phaseOffset=(phase.valueAsNumber-breakerProfile(0,0).phase)*BREAKER_PERIOD
  }
  panel.addEventListener('change',saveSettings)
  function present(draw:()=>void){
    if(quality.level==='high'&&!(import.meta.env.DEV&&params.get('finish')==='off')){
      finish.render(camera,studies[current].id,sky.value,draw,runtime.sunDepth)
    }else draw()
  }
  function update(){
    const warm=timing?.pending?performance.now():0
    const foam=el<HTMLInputElement>('#foam').valueAsNumber
    const sceneTime=runtime.time+phaseOffset
    if(studies[current].id==='surf' && document.activeElement!==phase)
      phase.valueAsNumber=breakerProfile(0,sceneTime).phase
    runtime.viewMode?.(cameraMode.value)
    runtime.weather?.(renderer,sky.value as SkyStyle)
    runtime.prepare?.(renderer,camera,spray.checked)
    if(runtime.ocean)runtime.ocean.glow.value=glow.valueAsNumber
    runtime.update(renderer,phaseOffset,spray.checked,foam,discharge())
    if(runtime.readings&&!runtime.pilot?.pose)el('#hint').textContent=runtime.readings()
    helm?.display()
    if(explorer)explorer.place(camera)
    else rig.place(studies[current].id,cameraMode.value,runtime,phaseOffset)
    if(warm)timing?.warm(warm)
  }
  function render(){
    present(()=>{
      if(runtime.render)runtime.render(renderer,camera)
      else renderer.render(scene,camera)
    })
    dirty=false
    if(applyDetail){
      if(!el('#preview').hidden){invalidate();return}
      cover=coverWater(canvas)
      applyDetail()
      applyDetail=undefined
    }
    if(ready&&cover&&!cover.classList.contains('fading')){
      const layer=cover
      layer.classList.add('fading')
      layer.onanimationend=()=>{
        layer.remove()
        if(cover!==layer)return
        cover=undefined
        state.hidden=true
        invalidate()
      }
    }
    timing?.frame(gpu,ready&&!cover)
    if(ready&&detailFrame){
      const done=detailFrame
      detailFrame=undefined
      void gpu.queue.onSubmittedWorkDone().then(done,done)
    }
  }
  function draw(){
    update()
    render()
  }
  function advance(dt:number){
    runtime.viewMode?.(cameraMode.value)
    if(explorer)explorer.advance(dt,sample!,()=>runtime.step(renderer,1/60,wake.checked,discharge(),camera))
    else runtime.step(renderer,dt,wake.checked,discharge(),camera)
  }
  async function reveal(loaded:Runtime){
    const complete=new Promise<void>(resolve=>{detailFrame=resolve})
    const full=ready
    await gpu.queue.onSubmittedWorkDone()
    if(!active||runtime!==loaded||unsupported)return
    if(!full){
      state.textContent='Loading detail…'
      let timeout=0
      await Promise.race([complete,new Promise<void>(resolve=>{timeout=window.setTimeout(resolve,700)})])
      clearTimeout(timeout)
      if(!active||runtime!==loaded||unsupported)return
    }
    detailFrame=undefined
    revealWater()
    state.hidden=ready
    state.textContent='Loading detail…'
  }
  function change(i:number,mode?:string){
    target=(i+studies.length)%studies.length
    if(manual){
      load(target,mode)
      if(mode)cameraMode.value=mode
      saveSettings()
      draw()
      return
    }
    const turn=++serial
    const {id,name}=studies[target]
    const stale=()=>turn!==serial||unsupported
    async function switchTo(){
      const start=params.has('timing')?performance.now():0
      changing=true
      release()
      if(timing){
        el('#timing').remove()
        timing=undefined
      }
      delete canvas.dataset.ready
      menu.value=id
      const poster=showWaterPoster(id,name)
      const modules=loadRuntime(id,high(id))
      const prepared=prepare(id,quality.level==='high',!!start)
      startAssets(id,quality.level==='high',[modules,prepared?.loaded])
      const painted=start?posterTime(poster):undefined
      state.hidden=false
      state.textContent='Loading '+name+'…'
      // Let the selection and poster paint before constructing the new scene.
      const [next]=await Promise.all([modules,assetsReady(),prepared?.ready,
        new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))])
      if(stale())return
      if(painted){
        timing=loadTiming(start)
        timing.attach(renderer,gpu,quality.level)
        void painted.then(timing.painted)
      }
      builders=next
      load(target,mode)
      if(mode)cameraMode.value=mode
      saveSettings()
      await Promise.all([runtime.preview,opening])
      if(stale())return
      await new Promise(requestAnimationFrame)
      if(stale())return
      update()
      // Give input a turn between the initial simulation and render passes.
      await new Promise(requestAnimationFrame)
      if(stale())return
      render()
      changing=false
      last=performance.now()
      canvas.dataset.ready='yes'
      await reveal(runtime)
    }
    void switchTo().catch(error=>{if(!stale())fail(error)})
  }
  launch.onclick=()=>{
    if(!active)return
    runtime.bounce?.launch(discharge())
    invalidate()
    if(manual)draw()
  }
  el('#restart').onclick=()=>change(current)
  shoaling.onchange=experiment.onchange=fit.onchange=layout.onchange=()=>change(current)
  menu.onchange=()=>change(menu.selectedIndex)
  el('#next').onclick=()=>change(target+1)
  el('#prev').onclick=()=>change(target-1)
  rain.oninput=()=>runtime.rain?.setIntensity(rain.valueAsNumber)
  lightning.onchange=()=>runtime.rain?.setLightning(lightning.checked)
  pause.onclick=toggle
  el('#settings').onclick=()=>{
    panel.hidden=!panel.hidden
    el('#settings').setAttribute('aria-expanded',String(!panel.hidden))
  }
  el('#reset').onclick=()=>{reset();saveSettings()}
  cameraMode.onchange=()=>{if(cameraMode.value==='orbit')reset()}
  window.addEventListener('keydown',e=>{
    if(unsupported||explore||e.target!==document.body||!document.body.dataset.waterBackend)return
    if(studies[current].id==='flood'&&e.code==='KeyG'&&!e.repeat){
      flow.valueAsNumber=flow.valueAsNumber===.25?1.5:.25
      gateLabel()
      saveSettings()
      invalidate()
    }
    if(e.code==='Space'){e.preventDefault();toggle()}
    if(!embed&&e.code==='ArrowRight')change(target+1)
    if(!embed&&e.code==='ArrowLeft')change(target-1)
    if(e.code==='KeyH')el('#ui').hidden=!el('#ui').hidden
  })
  const start=new Vector2(), pointer=new Vector2(), ray=new Raycaster()
  const hit=new Vector3()
  canvas.addEventListener('pointerdown',e=>start.set(e.clientX,e.clientY))
  canvas.addEventListener('pointerup',e=>{
    if(!active||changing||explorer||runtime.grab||start.distanceTo(pointer.set(e.clientX,e.clientY))>5)return
    ray.setFromCamera(pointer.set(e.clientX/innerWidth*2-1,1-e.clientY/innerHeight*2),camera)
    if(!runtime.pickSolid?.(ray,hit)&&!pickSurface(ray.ray,runtime.elevation,hit))return
    runtime.splash(hit.x,hit.z,1.4)
    if(runtime.bounce)invalidate()
  })
  let measuring=false
  type Samples={frames?:number;warmup?:number}
  async function measure(kind:'wall'|'gpu'|'layers',options:Samples){
    if(!manual)throw Error('Append ?manual to measure without the animation loop')
    if(measuring)throw Error('Measurement already running')
    measuring=true
    const start=runtime.time,initial=runtime
    function simulate(){
      if(initial!==runtime)throw Error('Scene changed while measuring')
      advance(1/60)
    }
    try{
      await initial.ready
      if(initial!==runtime)throw Error('Scene changed while measuring')
      let result
      if(kind==='wall'){
        const {benchmark}=await import('./benchmark')
        result=await benchmark({...options,canvas,device:gpu,simulate,render:draw})
      }else{
        const {profileGPU,profileOceanLayers}=await import('./gpu-profile')
        if(kind==='layers'){
          draw()
          result=await profileOceanLayers(renderer,scene,camera,options)
        }else result=await profileGPU(renderer,()=>{simulate();draw()},options)
      }
      if(initial!==runtime)throw Error('Scene changed while measuring')
      return {...result,scene:studies[current].id,start,phaseOffset,camera:cameraMode.value,
        phase:studies[current].id==="surf"?Number((breakerProfile(0,0).phase+phaseOffset/BREAKER_PERIOD).toFixed(3)):undefined,
        eye:camera.position.toArray(),orientation:camera.quaternion.toArray(),fov:camera.fov,
        rain:runtime.rain?rain.valueAsNumber:undefined,lightning:!!runtime.rain&&lightning.checked,
        sky:runtime.weather?sky.value:undefined,flow:!flow.parentElement!.hidden||!jets.parentElement!.hidden?discharge():undefined,spray:spray.checked,wake:!wake.parentElement!.hidden&&wake.checked,foam:el<HTMLInputElement>('#foam').valueAsNumber,
        ...runtime.waterSettings,shoaling:!!runtime.shoaling,anisotropy:fit.value==='sheet',bounce:runtime.bounce?.mode==='gpu'?'gpu':!!runtime.bounce,
        transmission:runtime.transmission,reflections:runtime.reflections,grid:runtime.grid}
    }finally{measuring=false}
  }
  if(import.meta.env.DEV) Object.assign(window,{lab:{
    renderer,draw,change,splash:(x:number,z:number,strength=1.4)=>runtime.splash(x,z,strength),get pose(){return runtime.pilot?.pose},get ocean(){return runtime.ocean},
    async exploration(){
      if(!explorer)return
      const {x,y,z}=camera.position
      const ground=runtime.shore?.bed(x,z)??runtime.cameraFloor(x,z)
      const water=await runtime.sampleWater?.(renderer,x,z)??runtime.elevation(x,z)
      return {pose:explorer.pose,eye:{x,y,z},water,ground}
    },
    get impactor(){
      const ball=runtime.grab?.sphere()??runtime.bounce?.sphere?.()
      if(!ball)return
      const projected=new Vector3(ball.x,ball.y,ball.z).project(camera)
      return {...ball,px:(projected.x+1)*innerWidth/2,py:(1-projected.y)*innerHeight/2}
    },
    benchmark:(options:Samples & {cadence?:boolean}={})=>measure('wall',options),
    profile:({layers,...options}:Samples & {layers?:boolean}={})=>measure(layers?'layers':'gpu',options),
    async capture(n:number){
      if(!manual||measuring)throw Error('Captures require an idle manual session')
      const initial=runtime
      const check=()=>{if(initial!==runtime)throw Error('Scene changed while capturing')}
      await initial.ready
      check()
      return stepCapture(n,()=>{check();advance(1/60)},()=>{check();draw()},()=>gpu.queue.onSubmittedWorkDone(),initial.bounce?.sync)
    },
    captureSpheres(){
      if(!manual||measuring||!runtime.renderSpheres)throw Error('Expected a manual ellipsoid capture')
      // Reuse the last draw's camera, lighting and buffers without advancing the solver.
      present(()=>runtime.renderSpheres!(renderer,camera))
      return gpu.queue.onSubmittedWorkDone()
    },
    ticks(n:number){for(let i=0;i<n;i++)advance(1/60);draw()},
  }})
  if(params.has('clean'))el('#ui').hidden=true
  let last=performance.now(), startFPS=last, frames=0
  if(!manual){
    if(runtime!.preview||opening){
      if(runtime!.preview)state.textContent='Loading hull…'
      try{await Promise.all([runtime!.preview,opening])}
      catch(error){if(!serial)throw error}
    }
    if(!serial)state.textContent='Starting water…'
    await new Promise(requestAnimationFrame)
    if(unsupported)return
  }
  function loop(now:number){
    if(unsupported)return
    if(changing){requestAnimationFrame(loop);return}
    if(!stopped){
      const id=studies[current].id
      // A late particle frame must not make the next one pay for every
      // missed 120 Hz solve. Discard excess wall time in live playback.
      const rate=speed.valueAsNumber
      const limit=id==='tank'||id==='flume'?Math.max(1,rate)/60:.05
      advance(Math.min(limit,Math.max(0,(now-last)*.001)*rate))
    }
    last=now
    if(!stopped||dirty)draw()
    if(stopped)quality.reset()
    else if(!document.hidden&&quality.slower(now)){
      resize()
      // Apply structural changes once, after the resolution step. Active
      // visitors and explorers get these on their next reset or scene.
      if(quality.level==='low'&&!interacted&&!explore)rebuildQuality()
    }
    if(now-startFPS>=650){
      el('#fps').textContent=stopped?'Paused':Math.round(frames*1000/(now-startFPS))+' FPS'
      frames=0;startFPS=now
    }
    frames++
    if(!manual)requestAnimationFrame(loop)
  }
  document.body.dataset.waterBackend='webgpu'
  if(serial){
    // A switch took ownership while the first model was downloading.
    requestAnimationFrame(loop)
    return
  }
  last=startFPS=performance.now()
  loop(last)
  canvas.dataset.ready='yes'
  if(manual){
    state.hidden=true
    el('#preview').hidden=true
  }else await reveal(runtime!)
}
export async function start(capability:WaterCapabilities,modules?:Builders,painted?:Promise<number>,prepared?:Promise<void>){
  if(painted&&capability.backend==='webgpu'){
    timing=loadTiming()
    void painted.then(timing.painted)
  }
  if(capability.backend!=='webgpu'){
    await fallback(capability.reason,capability.backend==='webgl2')
    return
  }
  try{await init(modules,prepared)}
  catch(error){
    console.warn('WebGPU water could not start.',error)
    await fallback('WebGPU water could not start.')
  }
}
