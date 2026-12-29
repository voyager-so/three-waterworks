// Start the long mesh and surface requests before synchronous landscape
// generation. Match fetch's mode and credentials so the response is reused.
const assets=import.meta.glob<string>('./assets/{bay-*,surf-reef*,sky-*,galleon.bin}',{eager:true,query:'?url',import:'default'})
const rock=['bay-rock','bay-rock-normal']
const stone=['bay-shore.bin','bay-cliff','bay-cliff-normal',...rock]
const sand=['bay-sand','bay-sand-normal']
const pebbles=['bay-pebbles','bay-pebbles-normal']

// Removed preload links can still retain resources in the document's
// fetcher. Issue each hint once and let later scene fetches use the cache.
const hinted=new Set<string>()

export function preloadStudy(id:string,high:boolean){
  if(location.protocol==='file:')return
  const paths:string[]=[]
  switch(id){
    case 'galleon':
      void import('three/addons/libs/meshopt_decoder.module.js').catch(()=>{})
      paths.push('galleon.bin')
      if(high)paths.push('sky-overcast','sky-dusk')
      break
    case 'coast':
      paths.push(...pebbles)
      if(high)paths.push('sky-day',...stone,...sand,'surf-reef.bin','surf-reef')
      break
    case 'tide':
      paths.push(...stone)
      if(high)paths.push(...sand,'sky-evening')
      break
    case 'beacon':if(high)paths.push(...stone);break
    case 'river':if(high)paths.push('bay-shore.bin',...rock,...pebbles);break
    case 'surf':
      paths.push('surf-reef.bin','surf-reef')
      if(high)paths.push(...sand)
      break
    case 'reef':if(high)paths.push('sky-day');break
    case 'flood':if(high)paths.push(...rock,...sand);break
  }
  for(const path of paths){
    const href=assets['./assets/'+path+(path.endsWith('.bin')?'':'.webp')]
    if(!href||href.startsWith('data:')||hinted.has(href))continue
    hinted.add(href)
    const link=document.createElement('link')
    link.rel='preload'
    link.as='fetch'
    link.crossOrigin='anonymous'
    link.href=href
    link.onload=()=>link.remove()
    link.onerror=()=>{hinted.delete(href);link.remove()}
    document.head.append(link)
  }
}
