import type {Node} from 'three/webgpu'
import {uniform,wgslFn} from 'three/tsl'
import {createRiverTerrain,riverBed,riverCenter} from '../../demo/river-terrain'
import {createCistern,cisternSunWGSL,cisternSun,shadeMosaic} from '../../demo/cistern'
import {createPoolLight,poolRippleWGSL} from '../../demo/pool-light'
import {world} from './scenes/world'
import {water as ocean} from './scenes/ocean'
import {water as lagoon} from './scenes/lagoon'
import {water as coast} from './scenes/coast'
import {water as river} from './scenes/river'
import {water as pool} from './scenes/pool'
import {render} from '../render'
import {parameters} from './code'
import type {Settings} from './settings'
import type {Stage} from '../common'

const valley:NonNullable<Parameters<typeof river>[3]>=scene=>({
  bed:riverBed,centerline:riverCenter,dispose:createRiverTerrain(scene).dispose,
})

const gallery:NonNullable<Parameters<typeof pool>[3]>=({scene},field,tier)=>{
  const light=createPoolLight(field.field,cisternSunWGSL,tier==='high'?480:tier==='medium'?320:160)
  const building=createCistern(scene,light.light)
  const time=uniform(0),ripple=wgslFn(poolRippleWGSL)
  return {
    optics:{
      bedDepth:1.8,sunlight:cisternSun,
      receiver:(p,n)=>shadeMosaic(p,n,light.light(p)),
      ripples:p=>ripple(p,time) as Node<'vec3'>,
    },
    update(renderer){
      time.value=field.time
      light.update(renderer,field.time)
      building.update(field.time)
    },
    dispose(){building.dispose();light.dispose()},
  }
}

export async function preview(stage:Stage,current:()=>Settings){
  let view:ReturnType<typeof world>|undefined
  const redraw=await render(stage,()=>{
    const s=current()
    const {light,options,amount}=parameters(s)
    view=world(...light)
    const simulation=s.type==='pool'?pool(view,stage.tier,amount,gallery)
      :s.type==='river'?river(view,stage.tier,amount,valley)
      :{ocean,lagoon,coast}[s.type](view,stage.tier,options)
    return {...view,...simulation}
  })
  return (replace:boolean)=>{
    const s=current()
    if(!replace)view?.update(s.color,s.height,s.direction,s.clarity,s.foam)
    redraw(replace)
  }
}
