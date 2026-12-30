// The original vertex and index words, delta coded per component. Keeping
// the low and high bytes in separate planes gives gzip longer runs.
export async function meshStream(data:ArrayBuffer,kind:'shore'|'reef'|'plant'){
  const stream=new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))
  const buffer=await new Response(stream).arrayBuffer()
  const bytes=new Uint8Array(buffer),output=new Uint16Array(buffer.byteLength/2)
  let offset=0
  function planes(count:number,stride:number){
    for(let axis=0;axis<stride;axis++){
      const low=offset*2+axis*2*count
      let value=0
      for(let i=0;i<count;i++){
        const code=bytes[low+i]|bytes[low+count+i]<<8
        value+=(code>>>1)^-(code&1)
        output[offset+i*stride+axis]=value
      }
    }
    offset+=count*stride
  }
  const header=kind==='reef'?1:4,width=kind==='plant'?6:5
  const words=new Uint16Array(buffer)
  while(offset<words.length){
    const count=words[offset]
    const indices=kind==='reef'?words.length-1-count*width:
      (words[offset+2]+65536*words[offset+3])*(kind==='plant'?3:1)
    if(!count||offset+header+count*width+indices>words.length)throw Error('Invalid mesh stream')
    output.set(words.subarray(offset,offset+header),offset)
    offset+=header
    planes(count,width)
    planes(indices,1)
  }
  return output.buffer
}
