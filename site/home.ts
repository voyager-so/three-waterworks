import {base,copy,el,github,stage,startWhenVisible} from './common'
import {explore,featured,more} from './views'

el('#install').onclick=()=>copy(el('#install code').textContent!)
function section(title:string,items:typeof featured,interactive=false){
  el('.gallery').insertAdjacentHTML('beforeend',`<section><h2>${title}</h2>
  <div class="grid ${interactive?'five':''}">${items.map(({query,title,description,id})=>
    `<a href="${base}scenes/?${query.replaceAll('&','&amp;')}"><img loading="lazy" alt="" width="544" height="340" src="${base}thumbs/${id}.webp"><span>${title}</span><p>${description}</p></a>`).join('')}</div></section>`)
}
section('Featured scenes',featured)
section('Explore',explore,true)
section('More scenes',more)

el('footer').innerHTML=`<span>Three Waterworks</span><nav aria-label="Project">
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
