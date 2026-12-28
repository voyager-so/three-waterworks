import type {bakeCoastalTerrain} from './coastal-terrain.js'
import {N,shoalingFromArray} from './shoaling.js'

export type CoastalTerrain=ReturnType<typeof bakeCoastalTerrain>

// Little-endian CST1, solver width, then two float arrays. Bump the format
// when the spectrum, phase representation, extent or distance units change.
const format=0x31545343,header=8,channels=8*N*N
function byteCount(size:number){
  if(!Number.isInteger(size)||size<32||size>1024)throw RangeError('Invalid coastal grid size')
  return header+4*(size*size+channels)
}

/** A transferable copy. Neither the ocean nor its bake borrows these bytes. */
export function encodeCoastalTerrain({size,waterline,shoaling}:CoastalTerrain):ArrayBuffer{
  const out=new ArrayBuffer(byteCount(size))
  const view=new DataView(out)
  view.setUint32(0,format,true)
  view.setUint32(4,size,true)
  const atlas=shoaling.atlas.array
  if(waterline.length!==size*size||atlas.length!==channels)throw RangeError('Invalid terrain dimensions')
  let pos=header
  for(const source of [waterline,atlas]){
    for(let i=0;i<source.length;i++,pos+=4)view.setFloat32(pos,source[i],true)
  }
  return out
}

/** Restore a level bake from fetch().arrayBuffer() or a typed array slice. */
export function decodeCoastalTerrain(bytes:ArrayBuffer|Uint8Array):CoastalTerrain{
  const view=ArrayBuffer.isView(bytes)
    ?new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    :new DataView(bytes)
  if(view.byteLength<header||view.getUint32(0,true)!==format)throw RangeError('Unknown coastal terrain format')
  const size=view.getUint32(4,true)
  if(view.byteLength!==byteCount(size))throw RangeError('Invalid coastal terrain length')
  let pos=header
  function read(count:number,limit:number){
    const data=new Float32Array(count)
    for(let i=0;i<count;i++,pos+=4){
      const v=view.getFloat32(pos,true)
      if(!(Math.abs(v)<=limit))throw RangeError('Invalid coastal terrain sample')
      data[i]=v
    }
    return data
  }
  const waterline=read(size*size,2.5)
  // Max inverse depth is 1/.18 and wave coefficients stay below that.
  const shoaling=shoalingFromArray(read(channels,6))
  return {size,waterline,shoaling,dispose:()=>shoaling.dispose()}
}
