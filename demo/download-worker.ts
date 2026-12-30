// Consume the last mesh bodies and release the first batch of textures
// even if scene construction is occupying the main thread.
let meshes:Promise<void>
async function download(url:string){
  const start=performance.timeOrigin+performance.now()
  try{
    const response=await fetch(url)
    if(!response.ok)throw Error(response.statusText)
    const blob=await response.blob()
    self.postMessage({url,blob,start,end:performance.timeOrigin+performance.now()})
  }catch{
    self.postMessage({url})
  }
}

if(typeof self!=='undefined')self.onmessage=async({data}:{data:{urls:string[],detail:boolean}})=>{
  if(!data.detail){
    meshes=Promise.all(data.urls.map(download)).then(()=>{})
    return
  }
  await meshes
  const queue=data.urls
  async function next(){
    while(queue.length)await download(queue.shift()!)
  }
  await Promise.all(Array.from({length:6},next))
  self.close()
}
