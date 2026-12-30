import {startupQuality} from './viewer-quality'
import {startAssets} from './first-assets'
import {prepare} from './prepare'
import {posterTime,showWaterPoster} from './water-poster'
import {detectWaterCapabilities} from '../src/webgl/capabilities'
import {loadRuntime} from './load-runtime'
import {studies} from './catalog'

const params=new URLSearchParams(location.search)
const requested=params.get('scene')??'coast'
const {id,name}=studies.find(s=>s.id===requested)??studies[0]
const poster=showWaterPoster(id,name)
const painted=params.has('timing')?posterTime(poster):undefined

// Request the adapter, scene code and CPU data while the renderer downloads.
// Storm has different constructors by tier. Wait for Auto to pick one.
const capability=detectWaterCapabilities()
const level=startupQuality(params).level
const high=level==='high'
const viewer=import('./main')
const prepared=navigator.gpu?prepare(id,high,!!painted):undefined
const builders=capability.then(({backend})=>{
  if(backend!=='webgpu')return
  if(import.meta.env.DEV&&params.has('manual'))return import('./runtime').then(m=>m.constructors)
  const storm=id==='storm'
  const detailed=high&&!(import.meta.env.DEV&&params.has('coarse'))
  const modules=storm&&!level?undefined:loadRuntime(id,detailed)
  if(level)startAssets(id,high,[viewer,modules,prepared?.loaded])
  return modules
})
Promise.all([viewer,builders,capability]).then(([viewer,modules,device])=>
  viewer.start(device,modules,painted,prepared?.ready)).catch(error=>{
  const state=document.querySelector('#state')!
  state.textContent='Could not load water. '+String(error)
  state.removeAttribute('hidden')
})
