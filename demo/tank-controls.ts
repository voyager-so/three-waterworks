import { Plane, Raycaster, Sphere, Vector2, Vector3, type PerspectiveCamera, type Ray } from 'three/webgpu'

export interface Grab {
  sphere():{x:number,y:number,z:number,radius:number}
  move(x:number,y:number,z:number):void
  release():void
}

// Grab the projected point, preserving the initial offset from the centre.
// Using a fixed plane avoids accumulating depth drift over a long gesture.
export function pickSphere(ray:Ray,forward:Vector3,body:Grab){
  const {x,y,z,radius}=body.sphere()
  const center=new Vector3(x,y,z)
  const hit=new Vector3()
  if(!(radius>0)||!ray.intersectSphere(new Sphere(center,radius),hit))return
  const plane=new Plane().setFromNormalAndCoplanarPoint(forward,center)
  if(!ray.intersectPlane(plane,hit))return
  const offset=center.sub(hit)
  return (next:Ray)=>{
    if(!next.intersectPlane(plane,hit))return
    hit.add(offset)
    body.move(hit.x,hit.y,hit.z)
  }
}

export function bindGrab(canvas:HTMLCanvasElement,camera:PerspectiveCamera,body:Grab){
  const caster=new Raycaster(),uv=new Vector2()
  const abort=new AbortController()
  const options={capture:true,signal:abort.signal}
  let active:number|undefined,move:ReturnType<typeof pickSphere>
  function ray(e:PointerEvent){
    const rect=canvas.getBoundingClientRect()
    uv.set(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height)
    caster.setFromCamera(uv,camera)
    return caster.ray
  }
  function release(){
    if(active===undefined)return
    const id=active
    active=move=undefined
    if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id)
    body.release()
  }
  canvas.addEventListener('pointerdown',e=>{
    if(active!==undefined){e.stopImmediatePropagation();return}
    if(e.button!==0||!e.isPrimary)return
    move=pickSphere(ray(e),camera.getWorldDirection(new Vector3()),body)
    if(!move)return
    e.stopImmediatePropagation()
    active=e.pointerId
    canvas.setPointerCapture(active)
    move(caster.ray)
  },options)
  canvas.addEventListener('pointermove',e=>{
    if(e.pointerId!==active)return
    e.stopImmediatePropagation()
    move?.(ray(e))
  },options)
  function end(e:PointerEvent){
    if(e.pointerId!==active)return
    e.stopImmediatePropagation()
    release()
  }
  for(const event of ['pointerup','pointercancel','lostpointercapture'] as const)
    canvas.addEventListener(event,end,options)
  window.addEventListener('blur',release,{signal:abort.signal})
  return ()=>{abort.abort();release()}
}
