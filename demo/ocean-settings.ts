import type {OceanGridOptions} from '../src/ocean-grid'

export interface OceanSettings extends OceanGridOptions {
  spectrumSize?:128|256
  waveShadows?:boolean
  windSpeed?:number
  crossSwell?:boolean
  storm?:boolean
}

// Ignore options for other scenes so switching back restores their settings.
export function oceanSettings(id:string,params:URLSearchParams):OceanSettings{
  const spectral=['passage','rescue','offshore'].includes(id)
  const coastal=['reef','sunset','storm','cascade','surf'].includes(id)
  if(!spectral&&!coastal)return {}
  const settings:OceanSettings={}
  const density=Number(params.get('meshDensity'))
  const scale=Number(params.get('reflectionScale'))
  if(Number.isInteger(density)&&density>=1&&density<=12)settings.meshDensity=density
  if(id!=='offshore'&&params.get('reflections')!=='off'&&scale>=.125&&scale<=1)settings.reflectionScale=scale
  if(id==='offshore'||id==='rescue'){
    const speed=Number(params.get('windSpeed'))
    if(speed>=1&&speed<=25)settings.windSpeed=speed
    if(params.get('crossSwell')==='on')settings.crossSwell=true
  }
  const shadows=params.get('waveShadows')
  if(spectral&&(shadows==='off'||shadows==='on'))settings.waveShadows=shadows==='on'
  return settings
}
