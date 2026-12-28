import type {OceanGridOptions} from '../src/ocean-grid'

export interface OceanSettings extends OceanGridOptions {
  waveShadows?:boolean
}

// CLI tools reject malformed or inapplicable options. Interactive links can
// visit a different study and come back without losing their original tuning.
export function oceanSettings(id:string,params:URLSearchParams):OceanSettings{
  const spectral=['passage','rescue','offshore'].includes(id)
  const coastal=['reef','sunset','storm','cascade','surf'].includes(id)
  if(!spectral&&!coastal)return {}
  const settings:OceanSettings={}
  const density=Number(params.get('meshDensity'))
  const scale=Number(params.get('reflectionScale'))
  if(Number.isInteger(density)&&density>=1&&density<=12)settings.meshDensity=density
  if(id!=='offshore'&&params.get('reflections')!=='off'&&scale>=.125&&scale<=1)settings.reflectionScale=scale
  const shadows=params.get('waveShadows')
  if(spectral&&(shadows==='off'||shadows==='on'))settings.waveShadows=shadows==='on'
  return settings
}
