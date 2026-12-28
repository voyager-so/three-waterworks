import type {PerspectiveCamera} from 'three/webgpu'
import type {Runtime} from '../runtime'
import {auxiliary,homeward,type Destination} from './course'
import type {Input} from './input'
import {createWalker} from './walk'

const clamp=(x:number,min:number,max:number)=>Math.min(max,Math.max(min,x))
const framing={
  // Distance, eye height, aim height, shoulder offset in radians, half length.
  rescue:[20,6.6,2.1,.28,7],
  race:[7.3,2.75,.82,.12,2.5],
  sail:[16,5.9,4.3,-.43,4.1],
  night:[5.4,2.05,.46,.19,2.62],
}

type World=Pick<Runtime,'pilot'|'shore'|'splash'|'cameraFloor'|'elevation'|'time'>

export function createExplorer(id:Destination,runtime:World){
  const pilot=runtime.pilot
  pilot?.engage(runtime.time)
  const walker=runtime.shore&&createWalker(runtime.shore,runtime.splash)
  let heading=pilot?.pose?.heading??0,bank=0,pan=0,tilt=0,hold=0,carry=0

  function tick(input:Input,simulate:()=>void){
    const {forward,left,run,yaw,pitch,looking}=input
    if(id==='coast'){
      const p=walker!.pose
      p.heading+=yaw
      p.pitch=clamp(p.pitch+pitch,-1.39,1.05)
      walker!.tick(forward,left,run)
    }else{
      const p=pilot!.pose!
      pilot!.input.throttle=id==='sail'?auxiliary(p,forward):forward
      pilot!.input.rudder=homeward(id,p,left)
      pan+=yaw
      tilt=clamp(tilt-pitch,-.16,.76)
      if(looking)hold=48
      else if(hold>0)hold--
      else{
        pan-=Math.atan2(Math.sin(pan),Math.cos(pan))*.066
        tilt*=.934
      }
    }
    simulate()
    const p=pilot?.pose
    if(p){
      heading+=(p.heading-heading)*.077
      bank+=(clamp(p.yawRate*p.speed*.008,-.049,.049)-bank)*.085
    }
  }

  function place(camera:PerspectiveCamera){
    const eye=camera.position
    if(id==='coast'){
      const {x,z,heading,pitch}=walker!.pose
      eye.set(x,runtime.shore!.bed(x,z)+1.68,z)
      camera.rotation.set(pitch,heading+Math.PI,0,'YXZ')
      return
    }
    const {x,z,heading:bow}=pilot!.pose!
    const [back,height,aim,offset,half]=framing[id]
    const portrait=clamp((1-camera.aspect)*1.85,0,1)
    const angle=heading+pan+offset*(1-.67*portrait)
    // Allow room for both ends in a broadside phone view. Include the
    // nearer end’s depth when the boat is oblique to the image plane.
    const width=Math.max(.26,camera.aspect*Math.tan(camera.fov*Math.PI/360))
    const fit=half*(1.12*Math.abs(Math.sin(angle-bow))/width+Math.abs(Math.cos(angle-bow)))
    const distance=Math.max(back*(1+.2*portrait),fit)
    const radius=distance*Math.cos(tilt)
    eye.set(x-radius*Math.sin(angle),height+distance*Math.sin(tilt),z-radius*Math.cos(angle))
    eye.y=Math.max(eye.y,runtime.cameraFloor(eye.x,eye.z)+.22,runtime.elevation(eye.x,eye.z)+(id==='rescue'?1.6:.85))
    // Keep the sight line clear when orbiting behind an islet or a mooring.
    if(id==='race'||id==='sail')for(let i=4;i<10;i++){
      const t=i/10
      const floor=runtime.cameraFloor(x+(eye.x-x)*t,z+(eye.z-z)*t)
      eye.y=Math.max(eye.y,aim+(floor+.22-aim)/t)
    }
    camera.lookAt(x,aim,z)
    camera.rotateZ(bank)
  }
  return {
    place,get pose(){return walker?.pose??pilot!.pose!},
    advance(dt:number,sample:()=>Input,simulate:()=>void){
      carry+=Math.min(dt,.05)*60
      while(carry>=1-1e-9){
        carry--
        tick(sample(),simulate)
      }
    },
  }
}
