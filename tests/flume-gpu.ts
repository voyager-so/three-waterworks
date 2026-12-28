import { WebGPURenderer } from 'three/webgpu'
import { createParticleField } from '../src/particles/field'
import { localSolids, solidDistance } from '../src/particles/solids'
import { flumeLayouts, flumePlan, type FlumeLayout } from '../demo/flume-plan'

/** Follow the dam through each layout for 0.8 seconds. A serial CPU solve at
 * .22 / .11 m spacing gives these approximate fractions past x = .30:
 * crossbar .294 / .296, piles .295 / .301, sluice .128 / .135.
 * Use wide ranges for differences in device arithmetic and neighbour order.
 */
export async function checkFlume(renderer:WebGPURenderer,layout:FlumeLayout,full=false){
  const spacing=full ? .11 : .22
  const options=flumePlan(layout,spacing)
  const boundaries=localSolids(options.solids,options.domain,[0,2,0],spacing)
  const field=createParticleField(options)
  const n=full?25110:3360
  const radius=spacing/2,eps=2e-5
  const fail=(reason:string)=>{throw Error('Flume '+layout+' '+reason)}
  try{
    if(field.count!==n)fail('unexpected initial count '+field.count)
    let minClearance=Infinity
    for(let tick=12;tick<=96;tick+=12){
      field.step(renderer,12/120)
      const p=new Float32Array(await renderer.getArrayBufferAsync(field.positions))
      if(p.length!==4*n||!p.every(Number.isFinite))fail('invalid state at tick '+tick)
      let front=-4,rho=0,passed=0,far=0,under=0,slot=0,over=0
      for(let i=0;i<p.length;i+=4){
        const x=p[i],y=p[i+1],z=p[i+2]
        front=Math.max(front,x)
        rho+=p[i+3]/n
        minClearance=Math.min(minClearance,4-Math.abs(x),y,4-y,1.7-Math.abs(z))
        for(const solid of boundaries)
          minClearance=Math.min(minClearance,solidDistance(solid,x,y-2,z))
        if(x>.3)passed++
        if(x>2.1)far++
        if(layout==='sill'&&x>-.5&&x<-.09&&y<.5)under++
        if(layout==='sluice'&&x>-.11&&x<.23){
          if(y>=2.54)over++
          else{
            if(Math.abs(z)<.32+radius-eps||Math.abs(z)>.84-radius+eps)
              fail('particle inside the slotted gate at tick '+tick)
            slot++
          }
        }
      }
      if(minClearance<radius-eps)fail('boundary penetration at tick '+tick+' gap '+minClearance)
      if(tick!==96)continue
      const report={layout,n,front,rho,minClearance,passed:passed/n,far:far/n,under,slot,over}
      const obstruction=layout==='sluice'
      if(front<2.6||rho<.90||rho>1.10||report.far<.005||
        report.passed<(obstruction ? .06 : .20)||report.passed>(obstruction ? .19 : .39)||
        (layout==='sill'&&under<n*.005)||(obstruction&&(slot<n*.005||over<n*.001)))
        fail('transport outside expected range '+JSON.stringify(report))
      return report
    }
    return fail('missing final checkpoint')
  }finally{field.dispose()}
}

export async function probe(full=false){
  const renderer=new WebGPURenderer()
  renderer.setSize(16,16)
  await renderer.init()
  try{
    const device=(renderer.backend as unknown as {device:GPUDevice}).device
    const errors:string[]=[]
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
    const result=[]
    for(const {id} of flumeLayouts){
      result.push(await checkFlume(renderer,id,full))
      await device.queue.onSubmittedWorkDone()
      if(errors.length)throw Error(errors.join('\n'))
      if(renderer.info.memory.storageAttributes!==0)throw Error('Flume buffers retained')
    }
    return result
  }finally{await renderer.dispose()}
}
