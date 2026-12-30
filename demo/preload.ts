type Batch={closed:boolean,jobs:Promise<()=>void>[],first:Promise<unknown>[]}
let collecting:Batch|undefined

export function opening<T>(work:Promise<T>){
  collecting?.first.push(work)
  return work
}

// A shore mesh spawns plants once it knows the shape of the ledges.
// Register those reads on the original scene, even after a switch.
export function nested(){
  const batch=collecting
  return (build:()=>void)=>{
    const previous=collecting
    collecting=batch?.closed?undefined:batch
    try{build()}finally{collecting=previous}
  }
}

// Begin decoding immediately but publish changes together between draws.
// Manual capture and standalone constructors need no synchronization.
export function detail<T>(read:()=>Promise<T>):Promise<T>{
  const batch=collecting
  if(!batch)return read()
  return new Promise((resolve,reject)=>{
    batch.jobs.push(read().then(value=>()=>resolve(value),error=>()=>reject(error)))
  })
}

export function collectDetails<T>(build:()=>T){
  const batch:Batch={closed:false,jobs:[],first:[]}
  collecting=batch
  async function inputs(){
    try{
      while(batch.first.length)await Promise.all(batch.first.splice(0))
    }finally{batch.closed=true}
  }
  try{
    const result=build()
    return {result,jobs:batch.jobs,first:inputs()}
  }finally{collecting=undefined}
}

// Copy just the final lightweight frame while the WebGPU drawing buffer
// is still valid. Never transition the page or its controls.
export function coverWater(canvas:HTMLCanvasElement){
  const cover=document.createElement('canvas')
  cover.width=canvas.width
  cover.height=canvas.height
  cover.style.pointerEvents='none'
  cover.setAttribute('aria-hidden','true')
  const ctx=cover.getContext('2d')
  if(!ctx)return
  ctx.drawImage(canvas,0,0)
  canvas.after(cover)
  return cover
}
