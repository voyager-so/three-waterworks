import type {Kind,Settings,Tier} from './settings'

// Only pass overrides to the preset or scene function. The preview and
// standalone program use these same arguments, in the same order.
export function parameters(s:Settings){
  const light:[string,number,number,number?,number?]=[s.color,s.height,s.direction]
  if(s.clarity!==1||s.foam!==1)light.push(s.clarity)
  if(s.foam!==1)light.push(s.foam)
  const options:{windSpeed?:number,fetch?:number,sky?:'sunset',swellScale?:number}={}
  if(s.type==='ocean'){
    if(s.wind!==12)options.windSpeed=s.wind
    if(s.fetch!==160)options.fetch=s.fetch*1000
    if(s.look==='Last light')options.sky='sunset'
  }
  if(s.type==='lagoon'&&s.waves!==.8||s.type==='coast'&&s.waves!==1)options.swellScale=s.waves
  const amount=s.type==='river'?(s.flow===2?undefined:s.flow):s.type==='pool'&&s.splash!==1?s.splash:undefined
  return {light,options,amount}
}

export type Sources=Record<Kind|'world',string>
export function program(files:Sources,s:Settings,tier:Tier){
  const {light,options,amount}=parameters(s)
  const args=[tier,amount??(Object.keys(options).length?options:undefined)].filter(v=>v!==undefined)
  const setup=files[s.type].replace(/^import type \{world\} from '\.\/world'\r?\n/m,'')
  const [imports,body]=setup.split('export function water')
  return `import {ACESFilmicToneMapping, WebGPURenderer as Renderer} from 'three/webgpu'
import {initWaterRenderer} from 'three-waterworks'
${imports.trimEnd()}
${files.world}
export function water${body}
const renderer = await initWaterRenderer(new Renderer({antialias: true}))
renderer.toneMapping = ACESFilmicToneMapping
document.body.style.margin = '0'
renderer.domElement.style.display = 'block'
document.body.append(renderer.domElement)
const view = world(${light.map(v=>JSON.stringify(v)).join(', ')})
const simulation = water(view, ${args.map(v=>JSON.stringify(v)).join(', ')})
function resize() {
  renderer.setPixelRatio(${resolution[tier]})
  renderer.setSize(innerWidth, innerHeight)
  view.camera.aspect = innerWidth / innerHeight
  view.camera.updateProjectionMatrix()
}
resize()
window.addEventListener('resize', resize)
let last = performance.now()
renderer.setAnimationLoop(now => {
  simulation.step(renderer, Math.min(.05, Math.max(0, (now - last) / 1000)))
  last = now
  renderer.render(view.scene, view.camera)
})
export async function dispose() {
  window.removeEventListener('resize', resize)
  await renderer.setAnimationLoop(null)
  simulation.dispose()
  await renderer.dispose()
}
`
}
export const resolution={low:.8,medium:1,high:1.4}
