export const types={ocean:'Open ocean',lagoon:'Lagoon',coast:'Coast',river:'River',pool:'Pool'}
export type Kind=keyof typeof types
export const tiers=['low','medium','high'] as const
export type Tier=typeof tiers[number]
export type Quality=Tier|'auto'

export const ranges={
  wind:['Wind',4,19,1,' m/s'],
  fetch:['Wind travel distance',10,260,5,' km'],
  waves:['Wave size',.1,1.5,.05,'×'],
  flow:['Current speed',.5,4,.1,' m/s'],
  splash:['Splash size',.3,2,.1,'×'],
  clarity:['Clarity',.2,3,.1,'×'],
  foam:['Foam',0,2,.05,'×'],
  height:['Sun height',3,85,1,'°'],
  direction:['Sun direction',-180,180,1,'°'],
} as const
type Key=keyof typeof ranges
export interface Settings extends Record<Key,number>{
  type:Kind
  quality:Quality
  color:string
  look:string
}
const initial={wind:12,fetch:160,waves:1,flow:2,splash:1,clarity:1,foam:1,height:24,direction:-18,color:'#167b88'}
const looks:Record<Kind,Record<string,Partial<typeof initial>>>={
  ocean:{Atlantic:{},'Trade winds':{wind:8,fetch:65,height:54,color:'#1a98a0'},'Last light':{wind:10,fetch:100,height:6,direction:7,color:'#294466'}},
  lagoon:{Turquoise:{waves:.8,color:'#14bba8',height:49},'Still morning':{waves:.2,color:'#649696',height:13},'High tide':{waves:1.4,color:'#297ab2'}},
  coast:{'Sand bar':{color:'#209591',direction:-55},'Shore break':{waves:1.4,foam:1.4,color:'#187893'},'Low sun':{height:8,waves:.6,color:'#467879',direction:-45}},
  river:{Rapids:{color:'#207973',height:20,direction:-28,clarity:.3},'Slow bend':{flow:.7,foam:.4,color:'#538e85'},'Snowmelt':{flow:3.7,foam:1.6,color:'#1296af',clarity:.5}},
  pool:{Lido:{color:'#0c94a2',height:59,direction:-55},'Blue tile':{color:'#246cce',splash:1.7,clarity:.6},'Quiet hour':{splash:.4,color:'#60b693',height:14}},
}
const motion:Record<Kind,Key[]>={
  ocean:['wind','fetch'],lagoon:['waves'],coast:['waves'],river:['flow'],pool:['splash'],
}
export const names=(kind:Kind)=>Object.keys(looks[kind])
export function controls(kind:Kind):Key[]{
  const keys=motion[kind].slice()
  if(kind!=='ocean')keys.push('clarity')
  return [...keys,'foam','height','direction']
}
export function defaults(type:Kind,look=names(type)[0],quality:Quality='auto'):Settings{
  return {...initial,...looks[type][look],type,look,quality}
}
export function encode(s:Settings){
  const p=new URLSearchParams({type:s.type,look:s.look})
  const base=defaults(s.type,s.look)
  for(const key of [...controls(s.type),'color','quality'] as const){
    if(s[key]!==base[key])p.set(key,String(s[key]))
  }
  return '#'+p
}
export function decode(hash:string){
  const p=new URLSearchParams(hash.replace(/^#/,''))
  const type=p.get('type') as Kind
  const kind=Object.hasOwn(types,type)?type:'ocean'
  const look=names(kind).find(name=>name===p.get('look'))
  const s=defaults(kind,look,tiers.find(t=>t===p.get('quality')))
  const color=p.get('color')
  if(color&&/^#[\da-f]{6}$/i.test(color))s.color=color
  for(const key of controls(kind)){
    const raw=p.get(key)
    if(!raw?.trim()||!Number.isFinite(Number(raw)))continue
    const [,min,max,step]=ranges[key]
    s[key]=Number((Math.round(Math.max(min,Math.min(max,Number(raw)))/step)*step).toFixed(2))
  }
  return s
}
