import {PerspectiveCamera,Scene,WebGPURenderer} from 'three/webgpu'
import {createInteractionQueries,createOcean,createInteractionField} from '../src/index'

function near(a:number,b:number){
  if(!(Math.abs(a-b)<1e-5))throw Error(a+' != '+b)
}
export async function probe(){
  const renderer=new WebGPURenderer()
  await renderer.init()
  renderer.setSize(32,32)
  const shoreline={start:0,end:4}
  const scene=new Scene()
  const ocean=createOcean(scene,{size:65,shoreline})
  const pool=ocean.simulation
  const q=createInteractionQueries(pool,{shoreline,capacity:4})
  const moving=createInteractionField({moving:true,size:65,style:'reef',swellScale:0})
  const wake=createInteractionQueries(moving)
  try{
    const camera=new PerspectiveCamera(55,1,.1,200)
    camera.position.set(0,3,7)
    camera.lookAt(0,0,0)
    for(let i=0;i<65*65;i++){
      const x=i%65-32,z=Math.floor(i/65)-32
      pool.field.setXYZW(i,.2+.01*x+.002*z,.03*(x+.5),.02*(z+.5),.4)
    }
    renderer.render(scene,camera)
    const [inside,edge,shore,out]=await q.sample(renderer,[
      {x:1.5,z:-.25},{x:30,z:0},{x:0,z:2},{x:-50,z:3}])
    near(inside.height,.2145)
    near(inside.velocity.x,.045)
    near(inside.velocity.z,-.005)
    near(inside.velocity.y,-.045)
    near(-inside.normal.x/inside.normal.y,.01)
    near(-inside.normal.z/inside.normal.y,.002)
    near(edge.height,.25)
    near(-edge.normal.x/edge.normal.y,.005-.375*.5)
    near(shore.height,.102)
    near(shore.foam,.2)
    near(-shore.normal.z/shore.normal.y,.001-.375*.204)
    near(out.height,0)
    near(out.normal.y,1)
    moving.follow(renderer,41,7)
    moving.splash(41,7,2)
    moving.step(renderer,1/60)
    const [live]=await wake.sample(renderer,[{x:41,z:7}])
    const state=new Float32Array(await renderer.getArrayBufferAsync(moving.field))
    const origin=moving.origin.value
    const i=4*(41-origin.x+32+(7-origin.y+32)*65)
    near(live.height,state[i])
    near(live.velocity.x,(state[i+1]+state[i-3])*.5)
    if(!live.height)throw Error('No splash')
    const [again]=await q.sample(renderer,[{x:0,z:0}])
    near(again.height,.2)
    return {inside,edge,shore,live}
  }finally{wake.dispose();moving.dispose();q.dispose();ocean.dispose();renderer.dispose()}
}
