interface Benchmark {
  cadence?: boolean
  frames?: number
  warmup?: number
  simulate: () => void
  render: () => void
  device: GPUDevice
  canvas: HTMLCanvasElement
}

/** Compare serial completion latency with pipelined animation callbacks.
 * Both advance the same fixed amount of simulation per submitted frame. */
export async function benchmark({
  device, canvas, simulate, render, frames=120, warmup=30, cadence=false,
}:Benchmark) {
  if(!Number.isInteger(frames)||frames<1||!Number.isInteger(warmup)||warmup<0)throw Error('Invalid sample count')
  const info=device.adapterInfo
  const software=info.isFallbackAdapter||/swiftshader|llvmpipe|lavapipe/i.test([info.architecture,info.description].join(' '))
  const times:number[]=[]
  const width=canvas.width,height=canvas.height
  function check(){
    if(canvas.width!==width||canvas.height!==height)throw Error('Resized during benchmark')
    if(document.hidden)throw Error('Keep the benchmark tab visible')
  }
  let drainTailMs:number|undefined
  if(cadence){
    const next=()=>new Promise<number>(resolve=>requestAnimationFrame(()=>resolve(performance.now())))
    for(let i=0;i<warmup;i++){
      await next()
      check()
      simulate()
      render()
    }
    await device.queue.onSubmittedWorkDone()
    let last=await next()
    for(let i=0;i<frames;i++){
      check()
      simulate()
      render()
      // One queue fence for the entire measured block, in parallel with
      // the last callback. Include any outstanding work in throughput.
      const drained=i===frames-1?device.queue.onSubmittedWorkDone():undefined
      const now=await next()
      times.push(now-last)
      last=now
      if(drained){
        await drained
        drainTailMs=performance.now()-now
      }
    }
    check()
  }else{
    for(let i=-warmup;i<frames;i++){
      check()
      const t=performance.now()
      simulate()
      render()
      await device.queue.onSubmittedWorkDone()
      if(i>=0)times.push(performance.now()-t)
    }
  }
  const sorted=times.slice().sort((a,b)=>a-b)
  const quantile=(p:number)=>sorted[Math.ceil(p*frames)-1]
  return {
    drainTailMs,
    metric:cadence?'animation callback intervals (ms)':'serial wall time (ms) including JS and queue completion',
    adapter:{vendor:info.vendor,architecture:info.architecture,description:info.description},
    software, browser:navigator.userAgent, width,height, frames,warmup,
    p50:quantile(.5),p95:quantile(.95),samples:times,
  }
}
