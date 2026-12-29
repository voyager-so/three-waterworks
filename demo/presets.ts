import {flumeLayouts,type FlumeLayout} from './flume-plan'
// Share configuration, never dynamic state. A link always starts from the
// same initialized study; it does not claim to serialize GPU history.
const ranges={
  phase:[0,1],rain:[0,1],jets:[0,1.5],flow:[.25,1.5],speed:[.1,1.5],foam:[0,2],glow:[0,2],
} as const
const toggles=['wake','spray','lightning'] as const
type RangeKey=keyof typeof ranges
type ToggleKey=typeof toggles[number]
export type Preset=Partial<Record<RangeKey,number>&Record<ToggleKey,boolean>&{
  camera:string,sky:string,layout:FlumeLayout,
}>
export function parsePreset(params:URLSearchParams):Preset{
  const preset:Preset={}
  for(const key of Object.keys(ranges) as RangeKey[]){
    if(key==='phase'&&params.get('scene')!=='surf')continue
    if(key==='glow'&&params.get('scene')!=='night')continue
    const text=params.get(key)?.trim()
    if(!text)continue
    const value=Number(text)
    const [low,high]=ranges[key]
    if(Number.isFinite(value))preset[key]=Math.max(low,Math.min(high,value))
  }
  for(const key of toggles){
    const value=params.get(key)
    if(value==='on'||value==='off')preset[key]=value==='on'
  }
  if(params.get('scene')==='flume'){
    const layout=flumeLayouts.find(v=>v.id===params.get('layout'))
    if(layout)preset.layout=layout.id
  }
  const camera=params.get('camera'),sky=params.get('sky')
  if(camera&&(['orbit','follow','low','aerial'].includes(camera)||
    (camera==='deckside'&&params.get('scene')==='galleon')||
    (camera==='barrel'&&params.get('scene')==='surf')||
    ((camera==='breach'||camera==='manta')&&params.get('scene')==='dive')||
    (camera==='jets'&&params.get('scene')==='bath')))preset.camera=camera
  if(sky&&['day','storm','sunset'].includes(sky))preset.sky=sky
  return preset
}

export function recordPreset(params:URLSearchParams,scene:string,preset:Preset){
  for(const key of [...Object.keys(ranges),...toggles,'camera','sky','layout'])params.delete(key)
  params.set('scene',scene)
  for(const [key,value] of Object.entries(preset)){
    if(value!==undefined)params.set(key,typeof value==='boolean'?(value?'on':'off'):String(value))
  }
}
