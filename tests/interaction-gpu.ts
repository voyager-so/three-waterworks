import type { WebGPURenderer } from 'three/webgpu'
import { createInteractionField } from '../src/interaction'

/** Run in the browser with an initialized WebGPU renderer. Never read back buffers on the game path. */
export async function checkInteractionGPU(renderer: WebGPURenderer) {
  // An odd size tests partial workgroups. Samples are exactly 0.5 m apart.
  const sim = createInteractionField({size:129})
  const index = (x: number, z: number) => ((z*2+64)*sim.size + x*2+64)*4
  const read = async () => {
    const data = new Float32Array(await renderer.getArrayBufferAsync(sim.field))
    if (data.length !== 4*sim.size*sim.size) throw new Error('Unexpected water field buffer size')
    for (let i=0; i<data.length; i+=4) {
      const [h,vx,vz,foam] = [data[i],data[i+1],data[i+2],data[i+3]]
      if (!(Math.abs(h)<=0.951 && Math.abs(vx)<=2 && Math.abs(vz)<=2 && foam>=0 && foam<=1)) {
        throw new Error('Water field out of bounds or non-finite at cell '+(i/4))
      }
    }
    return data
  }
  try {
    sim.step(renderer,1/60)
    if ((await read()).some(value => value !== 0)) throw new Error('Still water drifted')
    sim.splash(2,-3)
    sim.step(renderer,1/60)
    const center = index(2,-3)
    const impact = await read()
    if (!(impact[center] > 0.6 && impact[center+3] > 0.97)) {
      throw new Error('Missing height or whitewater at impulse')
    }
    for (let i=0; i<40; i++) sim.step(renderer,1/60)
    const ring = await read()
    const amplitude = ring[index(4,-3)]
    if (!(amplitude > 0.01 && Math.abs(amplitude-ring[index(2,-1)]) < 0.0001)) {
      throw new Error('Expected a symmetric propagating ring at two metres')
    }
    if (!(ring[center+3] > 0.1 && ring[center+3] < impact[center+3])) {
      throw new Error('Expected persistent but decaying foam')
    }

    sim.setRocks([{x:2,z:-3,radius:1.2}])
    sim.step(renderer,1/60)
    if ((await read()).slice(center,center+4).some(value => value !== 0)) {
      throw new Error('Updated obstacle did not exclude water')
    }
    for (let i=0; i<20; i++) sim.step(renderer,1/60,{boat:{x:i/12,z:10,vx:5,vz:0}})
    const wake = await read()
    const stern = wake[index(-1,10)+3]
    if (!(stern > 0.5 && wake[index(10,10)+3] < 1e-6)) throw new Error('Missing or unbounded wake')
    // Compare identical, exactly representable trajectories with two update
    // rates. A frame-end-only force moves both 30 Hz substeps to the wrong
    // cell. Shore response should also agree across render frequencies.
    const run = async (hz: number) => {
      const patch = createInteractionField({size:65,style:'storm'})
      patch.setRocks([{x: -9,z: 0,radius: 2}])
      const hull = (x: number) => ({x,z:0,vx:7.5,vz:0})
      try {
        patch.step(renderer,0,{boat:hull(0)})
        for (let i=1; i<=hz/3; i++) patch.step(renderer,1/hz,{boat:hull(7.5*i/hz)})
        return new Float32Array(await renderer.getArrayBufferAsync(patch.field))
      } finally {
        patch.dispose()
      }
    }
    const fine = await run(60)
    const coarse = await run(30)
    let cadenceError = 0, wash = 0
    for (let i=0; i<fine.length; i++) {
      cadenceError = Math.max(cadenceError, Math.abs(fine[i]-coarse[i]))
      if (i%4 === 3 && Math.floor(i/4)%65 < 26) wash = Math.max(wash, fine[i])
    }
    if (!(cadenceError < 1e-4)) throw new Error('Cadence-dependent motion: '+cadenceError)
    if (!(wash > 0.02)) throw new Error('Missing wash at exposed shore')
    // Constant forcing should drive a positive downstream current, without
    // a direct height source. Disable the analytic ocean to isolate it.
    const pool=createInteractionField({size:129,style:'reef',swellScale:0})
    let current=0, mean=0, churn=0
    try{
      pool.setInflow(0,0,8,1)
      for(let i=0;i<30;i++)pool.step(renderer,1/60)
      const values=new Float32Array(await renderer.getArrayBufferAsync(pool.field))
      for(let i=0;i<values.length;i+=4)mean+=values[i]/pool.size**2
      current=values[index(0,.5)+2]
      churn=values[index(0,0)+3]
      if(!(Math.abs(mean)<.0001 && current>.1 && churn>.35)){
        throw Error('Unexpected inflow response '+JSON.stringify({current,mean,churn}))
      }
    }finally{pool.dispose()}
    return {current,mean,churn,impact: impact[center], ring: amplitude, residualFoam: ring[center+3], stern, cadenceError, wash}
  } finally {
    sim.dispose()
  }
}
