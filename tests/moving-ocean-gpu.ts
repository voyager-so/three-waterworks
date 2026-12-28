import {BoxGeometry,Mesh,MeshBasicMaterial,PerspectiveCamera,RenderTarget,Scene,WebGPURenderer} from 'three/webgpu'
import {createOcean} from '../src'

// Render the same world from opposite sides of the solver's hysteresis
// band. Advance neither the waves nor the camera during the comparison.
export async function checkMovingOcean(foamHistory=true){
  const renderer=new WebGPURenderer()
  renderer.setSize(320,180)
  await renderer.init()
  const scene=new Scene(),camera=new PerspectiveCamera(50,320/180,.1,1100)
  const target=new RenderTarget(320,180)
  const mark=new Mesh(new BoxGeometry(3,9,1),new MeshBasicMaterial({color:0xff1800}))
  mark.position.set(99,5,-106)
  scene.add(mark)
  const ocean=createOcean(scene,{moving:true,size:foamHistory?385:256,meshDensity:foamHistory?4:3,reflections:true,foamHistory})
  const pool=ocean.simulation
  const errors:string[]=[]
  const device=(renderer.backend as unknown as {device:GPUDevice}).device
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message))
  camera.position.set(99,4,-94)
  camera.lookAt(101,0,-103)
  async function image(){
    // Three updates non-bouncing reflectors once per animation frame.
    await new Promise(requestAnimationFrame)
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    renderer.setRenderTarget(null)
    return renderer.readRenderTargetPixelsAsync(target,0,0,320,180)
  }
  try{
    for(let i=0;i<=60;i++){
      const x=91+i*.2
      pool.follow(renderer,x,-100)
      if(i===48)ocean.splash(x,-99)
      ocean.step(renderer,1/60,{boat:{x,z:-100,vx:12,vz:0}})
    }
    const {x,y:z}=pool.origin.value
    pool.follow(renderer,x+2.99,z-2.99)
    const a=await image()
    if(!pool.follow(renderer,x+3,z-3))throw Error('Missing diagonal shift')
    pool.follow(renderer,x+2.99,z-2.99)
    const b=await image()
    ocean.foam.value=0
    const clear=await image()
    ocean.spray.visible=false
    const dry=await image()
    camera.position.set(93,1.5,-94)
    camera.lookAt(93,0,-111)
    mark.position.set(93,5,-115)
    const marked=await image()
    mark.visible=false
    const unmarked=await image()
    let seam=0,foam=0,spray=0,reflection=0
    for(let i=0;i<a.length;i++){
      seam=Math.max(seam,Math.abs(a[i]-b[i]))
      if(Math.abs(clear[i]-b[i])>10)foam++
      if(Math.abs(clear[i]-dry[i])>10)spray++
      // The mark itself projects above the midpoint of the frame.
      if(i>=dry.length*.56&&Math.abs(marked[i]-unmarked[i])>4)reflection++
    }
    if(errors.length)throw Error(errors.join('\n'))
    const stats={seam,foam,spray,reflection}
    if(seam>1||foam<500||spray<30||reflection<10)throw Error('Moving ocean '+JSON.stringify(stats))
    return stats
  }finally{
    ocean.dispose()
    mark.geometry.dispose()
    mark.material.dispose()
    target.dispose()
    renderer.dispose()
  }
}
