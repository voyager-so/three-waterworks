import {makeFroth,pack,volume} from '../src/detail/texture-data'
import {relief} from './relief'
import type {bayGrid} from './bay-bed'
import {SUN} from '../src/waves'

export const generators:{bay?:typeof bayGrid,islands?:()=>Float32Array[]}={}

function prepare(request:{bay:boolean,noise:boolean,compact:boolean,foam:boolean,froth:boolean,islands:boolean,site?:'reef'|'sunset'}){
  const {site}=request
  const noise=request.noise?volume(80):undefined
  const compact=request.compact?volume(48):undefined
  const islands=request.islands?generators.islands?.():undefined
  const foam=request.foam?pack():undefined
  const froth=request.froth?makeFroth(256):undefined
  const hills=site?relief(site,false,true,SUN[site]):undefined
  const grid=request.bay?generators.bay?.():undefined
  return {grid,noise,compact,islands,foam,froth,hills}
}
export type Prepared=ReturnType<typeof prepare>
self.onmessage=({data:request})=>{
  // The script body is complete. Downloads need not wait for generation.
  self.postMessage({loaded:true})
  const start=performance.now()
  const data=prepare(request)
  const transfers=[]
  if(data.grid)transfers.push(data.grid.positions.buffer,data.grid.mask.buffer)
  if(data.noise)transfers.push(data.noise.buffer)
  if(data.compact)transfers.push(data.compact.buffer)
  if(data.islands)for(const points of data.islands)transfers.push(points.buffer)
  if(data.froth)transfers.push(data.froth.buffer)
  if(data.foam)transfers.push(data.foam.buffer)
  if(data.hills)for(const array of Object.values(data.hills))transfers.push(array.buffer)
  self.postMessage({data,elapsed:performance.now()-start},{transfer:transfers})
}
