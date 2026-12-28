import {base,copy,el,stage,startWhenVisible} from '../common'
import {controls,decode,defaults,encode,names,ranges,types,type Kind} from './settings'
import {program,type Sources} from './code'

const raw=import.meta.glob('./scenes/*.ts',{query:'?raw',import:'default',eager:true})
const sources=Object.fromEntries(Object.entries(raw).map(([path,text])=>[path.slice('./scenes/'.length,-3),text])) as Sources
const live=stage()
const type=el<HTMLSelectElement>('#type'),look=el<HTMLSelectElement>('#look'),color=el<HTMLInputElement>('#color')
const tips={
  wind:'windSpeed',fetch:'fetch · Distance wind blows over water. Longer distances build larger waves.',
  waves:'swellScale',flow:'inletSpeed',splash:'field.splash · strength',clarity:'lighting.absorption',
  foam:'lighting.foam',height:'lighting.sun.position · elevation',direction:'lighting.sun.position · azimuth',
}
color.title='lighting.scattering and lighting.deepColor'
for(const [id,name] of Object.entries(types))type.add(new Option(name,id))
let s=decode(location.hash)
live.qualityTo(s.quality)
let redraw:(replace:boolean)=>void=()=>{}
let timer=0
function changed(rebuild:boolean,delay=0){
  s.quality=live.quality
  history.replaceState(null,'',encode(s))
  if(rebuild){
    clearTimeout(timer)
    timer=window.setTimeout(()=>redraw(true),delay)
  }else redraw(false)
}
live.change=()=>changed(true)
function populate(){
  type.value=s.type
  type.title={ocean:'createBluewater',lagoon:'createOcean',coast:'createCoast',river:'createRiverField + createRiverSurface',pool:'createBasinField + createBasinSurface'}[s.type]
  el<HTMLImageElement>('.poster').src=base+'thumbs/play-'+s.type+'.webp'
  look.replaceChildren(...names(s.type).map(name=>new Option(name,name)))
  look.value=s.look
  el('#hex').textContent=color.value=s.color
  const sliders=el('#sliders')
  sliders.replaceChildren()
  for(const key of controls(s.type)){
    const [name,min,max,step,unit]=ranges[key]
    const label=document.createElement('label')
    const input=document.createElement('input'),value=document.createElement('span')
    label.title=input.title=tips[key]
    label.append(name,value,input)
    sliders.append(label)
    Object.assign(input,{type:'range',min,max,step,value:s[key],id:key})
    input.setAttribute('aria-label',name)
    function show(){
      value.textContent=s[key].toFixed(step>=1?0:step===.1?1:2)+unit
      input.setAttribute('aria-valuetext',value.textContent)
      input.style.setProperty('--fill',100*(s[key]-min)/(max-min)+'%')
    }
    show()
    input.oninput=()=>{
      s[key]=input.valueAsNumber
      show()
      changed(['wind','fetch','waves','flow','splash'].includes(key),230)
    }
  }
}
function reset(name?:string){
  s=defaults(type.value as Kind,name,live.quality)
  populate()
  changed(true)
}
type.onchange=()=>reset()
look.onchange=()=>reset(look.value)
el('#reset').onclick=()=>{live.qualityTo('auto');reset()}
el('#random').onclick=()=>{
  for(const key of controls(s.type)){
    const [,min,max,step]=ranges[key]
    s[key]=Number((min+step*Math.round(Math.random()*(max-min)/step)).toFixed(2))
  }
  s.color=['#10737e','#357797','#327f64','#3395a2','#255292'][Math.floor(Math.random()*5)]
  populate()
  changed(true)
}
color.oninput=()=>{
  el('#hex').textContent=s.color=color.value
  changed(false)
}
el('#code').onclick=()=>copy(program(sources,s,live.tier))
el('#share').onclick=()=>copy(location.origin+location.pathname+encode(s))
window.onhashchange=()=>{
  s=decode(location.hash)
  live.qualityTo(s.quality)
  populate()
  changed(true)
}
populate()
startWhenVisible(live,async ()=>{
  const {preview}=await import('./preview')
  redraw=await preview(live,()=>s)
})
