import {base,copy,el,github,stage} from '../common'
import type {Host} from './frame'

const examples={
  basic:['Basic ocean','docs/GETTING-STARTED.md'],
  coast:['Breaking waves','docs/COAST.md'],
  boat:['Floating cargo','docs/BUOYANCY.md'],
  starter:['Drive a boat','examples/starter/README.md'],
  lighting:['Moving sun','docs/LIGHTING.md'],
  react:['React Three Fiber','docs/GETTING-STARTED.md#add-water-to-react-three-fiber-9'],
}
const sources=import.meta.glob('../../examples/*/main.{ts,tsx}',{query:'?raw',import:'default',eager:true})
const select=el<HTMLSelectElement>('#example')
for(const [id,[title]] of Object.entries(examples))select.add(new Option(title,id))
const live=stage()
let frame:Host|undefined,timeout=0
function sync(){
  if(live.failed){
    frame?.remove()
    clearTimeout(timeout)
  }else if(live.running){
    if(!frame){
      frame=document.createElement('iframe') as Host
      frame.stage=live
      frame.title=select.selectedOptions[0].text
      frame.src=base+'learn/frame.html?'+select.value
      live.box.prepend(frame)
    }
    frame.resume?.()
    clearTimeout(timeout)
    timeout=window.setTimeout(()=>{
      if(live.running&&!live.box.classList.contains('ready'))live.fail('Example startup timed out')
    },20000)
  }
}
live.visibility=sync
function show(){
  frame?.remove()
  frame=undefined
  live.loading()
  const id=location.hash.slice(1)
  const key=Object.hasOwn(examples,id)?id as keyof typeof examples:'basic'
  const [,guide]=examples[key]
  select.value=key
  el<HTMLImageElement>('.poster').src=base+'thumbs/learn-'+key+'.webp'
  const path='examples/'+key+'/main.'+(key==='react'?'tsx':'ts')
  el<HTMLAnchorElement>('#guide').href=github+'/blob/main/'+guide
  const link=el<HTMLAnchorElement>('#file')
  link.href=github+'/blob/main/'+path
  link.textContent=path+' ↗'
  const text=sources['../../'+path] as string
  el('#copy').onclick=()=>copy(text)
  const code=el('pre code')
  code.replaceChildren()
  const tokens=/(\/\/[^\n]*|'[^'\n]*'|"[^"\n]*"|\b(?:import|const|let|from|new|function|await|return|if|else|for|of|type|export)\b|\b\d+(?:\.\d+)?\b)/g
  text.split(tokens).forEach((part,i)=>{
    if(i%2===0){code.append(part);return}
    const span=document.createElement('span')
    span.className=part.startsWith('//')?'comment':/^['"]/.test(part)?'string':/^\d/.test(part)?'number':'keyword'
    span.textContent=part
    code.append(span)
  })
  el('pre').scrollTo(0,0)
  sync()
}
el('#next').onclick=()=>{
  location.hash=select.options[(select.selectedIndex+1)%select.length].value
}
select.onchange=()=>location.hash=select.value
window.onhashchange=show
show()
