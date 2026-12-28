import { BoxGeometry, GPUTimer, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu'
import { bluewaterPreset, createBluewater, createOcean, initWaterRenderer, oceanPreset } from '../src/index.js'

export async function makeQualityScene(kind:'ocean'|'bluewater'){
  const renderer=await initWaterRenderer(new WebGPURenderer({antialias:false}))
  renderer.setSize(1920,1080)
  document.body.style.margin='0'
  document.body.append(renderer.domElement)
  const camera=new PerspectiveCamera(48,16/9,.1,1500)
  camera.position.set(3,4.1,9)
  camera.lookAt(0,0,-10)
  const device=(renderer.backend as typeof renderer.backend & {device:GPUDevice}).device
  if(!renderer.hasFeature('timestamp-query'))throw Error('GPU timestamp-query unavailable')
  const geometry=new BoxGeometry(1.5,.6,3)
  const material=new MeshBasicMaterial({color:0xff7d36})
  const qualities=['default','low','medium','high','ultra'] as const
  const cases=qualities.map(quality=>{
    const scene=new Scene(),hull=new Mesh(geometry,material)
    scene.add(hull)
    const ocean=kind==='ocean'?createOcean(scene,quality==='default'?{style:'reef',swellScale:.8}:oceanPreset('tropical',quality)):undefined
    const blue=kind==='bluewater'?createBluewater(scene,quality==='default'?{sky:'day',windSpeed:12,fetch:160_000}:bluewaterPreset('atlantic',quality)):undefined
    return {quality,scene,hull,ocean,blue}
  })
  const timer=new GPUTimer(renderer)
  const dt=1/60
  let frame=0
  return {
    adapter:[device.adapterInfo.vendor,device.adapterInfo.architecture],
    async measure(reverse:boolean){
      const samples=cases.map(()=>[] as number[])
      for(let round=-20;round<100;round++,frame++){
        // Each case sees the same pose and time, and occupies each slot equally.
        for(let slot=0;slot<cases.length;slot++){
          const index=(frame+(reverse?cases.length-slot:slot))%cases.length
          const {scene,hull,ocean,blue}=cases[index]
          const t=frame*dt
          hull.position.set(3*Math.sin(t),.19,t*3-3)
          hull.rotation.y=.5
          timer.begin()
          if(ocean)ocean.step(renderer,dt,{boat:{x:hull.position.x,z:hull.position.z,vx:3*Math.cos(t),vz:3}})
          if(blue){
            blue.setVessel(hull.position.x,hull.position.z,hull.rotation.y,0,3,1.5)
            blue.update(renderer,t)
            blue.prepare(renderer,camera)
          }
          renderer.render(scene,camera)
          const stamp=await timer.end()
          if(!stamp||stamp.start==null||stamp.end==null||!Number.isFinite(stamp.delta)||stamp.delta<0)
            throw Error('Missing GPU timestamps')
          if(round>=0)samples[index].push(stamp.delta)
        }
      }
      return cases.map(({quality},index)=>{
        const sorted=samples[index].slice().sort((a,b)=>a-b)
        return {quality,median:(sorted[49]+sorted[50])/2,p90:sorted[89],samples:samples[index]}
      })
    },
    async dispose(){
      for(const {ocean,blue} of cases){
        ocean?.dispose()
        blue?.dispose()
      }
      geometry.dispose()
      material.dispose()
      await renderer.dispose()
    },
  }
}
