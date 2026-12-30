import SurfWorker from './surf-worker?worker'
import TerrainWorker from './terrain-worker?worker'
import type {Prepared} from './terrain-worker'
import {texels,volumes} from '../src/detail/texture-data'
import {hasLandscape,islandCache,preparedBay,remember} from './relief'

let cancel:(()=>void)|undefined
// Constructors fall back to synchronous generation if workers are unavailable.
export function prepare(id:string,high:boolean,timing:boolean){
  cancel?.()
  if(!['coast','passage','galleon','reef','sunset','surf','river','beacon','tide','flood','offshore','rescue'].includes(id))return
  const key=id+'-false-true'
  const bay=id==='coast'&&!preparedBay.grid
  const hills=high&&(id==='reef'||id==='sunset')&&!hasLandscape(key)
  const foam=high&&!texels.foam&&['coast','passage','reef','sunset','galleon','offshore','rescue'].includes(id)
  const noise=(id!=='river'||high)&&!volumes.has(80)
  const compact=id==='surf'&&!volumes.has(48)
  const islands=id==='surf'&&!islandCache.positions
  const froth=!texels.froth
  if(!bay&&!noise&&!compact&&!foam&&!froth&&!hills&&!islands)return
  let worker:Worker
  try{worker=islands||bay?new SurfWorker():new TerrainWorker()}catch{return}
  let downloaded!:()=>void
  const loaded=new Promise<void>(resolve=>{downloaded=resolve})
  const ready=new Promise<void>(resolve=>{
    function finish(){
      downloaded()
      worker.terminate()
      cancel=undefined
      resolve()
    }
    cancel=finish
    worker.onerror=event=>{event.preventDefault();finish()}
    worker.onmessageerror=finish
    worker.onmessage=({data:{data,elapsed}}:MessageEvent<{data:Prepared,elapsed:number}>)=>{
      if(cancel!==finish)return
      if(!data){downloaded();return}
      if(data.grid)preparedBay.grid=data.grid
      if(data.noise&&!volumes.has(80))volumes.set(80,data.noise)
      if(data.compact&&!volumes.has(48))volumes.set(48,data.compact)
      if(data.islands)islandCache.positions=data.islands
      texels.froth??=data.froth
      texels.foam??=data.foam
      if(data.hills)remember(key,data.hills)
      finish()
      if(timing)performance.measure('Worker',{start:performance.now()-elapsed,duration:elapsed})
    }
    try{worker.postMessage({bay,noise,compact,foam,froth,islands,site:hills?id:undefined})}catch{finish()}
  })
  return {loaded,ready}
}
