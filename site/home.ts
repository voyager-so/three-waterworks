import {base,copy,el,github,stage,startWhenVisible} from './common'
import {views} from './views'

el('#install').onclick=()=>copy(el('#install code').textContent!)
const explore={coast:'Walk the beach',rescue:'Drive the cutter',race:'Race at sunset',sail:'Sail the sloop',night:'Paddle the kayak'}
const feature=['cascade','river','flood','port','dive','flume','cargo','tide']
const names:Record<string,string>={
  reef:'Azure passage',storm:'Northern swell',sunset:'Last light',cascade:'Basalt falls',
  river:'Amber rapids',offshore:'Open Atlantic',dive:'Below the reef',bath:'The cistern',port:'Evening harbor',
  ice:'Drift ice',tank:'Dam break',passage:'Outer passage',tide:'Black arch',ballast:'Ballast tank',
  airlift:'Rotor wash',flood:'Floodgate',beacon:'Storm watch',ford:'River crossing',flume:'Impact flume',surf:'Point break',
  cargo:'Spilled cargo',flats:'The turning tide',
}
function section(title:string,items:Record<string,string>,interactive=false){
  el('.gallery').insertAdjacentHTML('beforeend',`<section><h2>${title}<small>${String(Object.keys(items).length).padStart(2,'0')}</small></h2>
  <div class="grid ${interactive?'five':''}">${Object.entries(items).map(([id,label])=>
    `<a href="${base}scenes/?scene=${id}${views[id]?'&'+views[id]:''}"><img loading="lazy" alt="" width="544" height="340" src="${base}thumbs/${id}.webp"><span>${label}</span></a>`).join('')}</div></section>`)
}
section('Explore',explore,true)
section('Featured scenes',Object.fromEntries(feature.map(id=>[id,names[id]])))
section('More scenes',Object.fromEntries(Object.entries(names).filter(([id])=>!feature.includes(id))))

el('footer').innerHTML=`<span>Three Waterworks by Voyager</span><nav aria-label="Project">
  <a href="${github}/blob/main/LICENSE-MIT">MIT</a><a href="${github}/blob/main/LICENSE-APACHE">Apache 2.0</a>
  <a href="${github}">GitHub ↗</a><a href="${github}/tree/main/docs">Docs ↗</a></nav>`

const live=stage()
startWhenVisible(live,async ()=>{
  const [{render},{bay}]=await Promise.all([import('./render'),import('./bay')])
  const redraw=await render(live,()=>bay(live))
  let fine=live.tier==='high'
  live.change=()=>{
    const next=live.tier==='high'
    redraw(fine!==next)
    fine=next
  }
})
