import {mantaCamera} from './manta'
import {breachView} from './breach'
import {flumePlan,type FlumeLayout} from './flume-plan'
import { barrelCamera } from './barrel'
import { resolveChase } from './chase'
import type { PerspectiveCamera } from 'three/webgpu'
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { StudyID } from './studies'
import type { Runtime } from './runtime'
import { riverCenter } from './scene-layout'

type Controls=Pick<OrbitControls,'target'|'enabled'|'enablePan'|'minDistance'|'maxDistance'|'maxPolarAngle'|'update'>

/** Keep the requested orbit independent of camera collision correction. */
export function createRig(camera:PerspectiveCamera,orbit:PerspectiveCamera,controls:Controls){
  let framing=1,raceTime=0
  controls.enablePan=false
  controls.maxPolarAngle=Math.PI*.485
  controls.minDistance=5
  controls.maxDistance=45
  let views=flumePlan().cameras
  function reset(id:StudyID,layout?:FlumeLayout){
    camera.near=id==='dive'?.05:.1
    camera.updateProjectionMatrix()
    controls.target.set(0,.85,0)
    controls.maxDistance=45
    const portrait=camera.aspect<1
    const falls=id==='cascade'
    controls.maxPolarAngle=falls?Math.PI*.56:Math.PI*.485
    const rescue=id==='rescue'||id==='passage'
    controls.minDistance=rescue?11:5
    if(id==='galleon'){
      controls.minDistance=24
      controls.maxDistance=110
      controls.target.set(0,9,0)
      orbit.position.set(38,13,-32)
    }else if(id==='flats'){
      controls.target.set(-1,.62,-14)
      orbit.position.set(7,2.52,-2)
    }else if(id==='cargo'){
      controls.minDistance=3.5
      controls.target.set(-.28,.18,3.34)
      orbit.position.set(.44,1.54,9.22)
    }else if(id==='coast'){
      if(portrait){
        controls.target.set(1.85,.04,1.4)
        orbit.position.set(-4.8,1.68,6.8)
      }else{
        controls.target.set(4.15,-.51,5.58)
        orbit.position.set(-5.5,1.79,13.22)
      }
    }else if(id==='sail'){
      controls.minDistance=6
      controls.maxDistance=32
      controls.target.set(0,.38,0)
      orbit.position.set(-7.01,2.16,-3.61)
    }else if(id==='night'){
      controls.minDistance=3.25
      controls.maxDistance=20
      controls.target.set(0,.42,0)
      orbit.position.set(4.11,1.26,3.48)
    }else if(id==='flume'){
      views=flumePlan(layout).cameras
      controls.minDistance=4.5
      controls.maxDistance=10
      controls.target.set(...views.orbit.target)
      orbit.position.set(...views.orbit.eye)
    }else if(id==='ford'){
      controls.minDistance=3
      controls.maxDistance=23
      controls.target.set(0,.55,0)
      orbit.position.set(6,2.36,6.75)
    }else if(id==='beacon'){
      controls.minDistance=7
      controls.maxDistance=42
      controls.target.set(-1.25,7.55,0)
      orbit.position.set(21.6,5.65,-15.7)
    }else if(id==='flood'){
      controls.minDistance=4
      controls.maxDistance=32
      controls.target.set(0,1.93,-11)
      orbit.position.set(2.34,3.03,-1.8)
    }else if(id==='airlift'){
      controls.minDistance=12
      controls.maxDistance=60
      controls.maxPolarAngle=1.78
      controls.target.set(0,4.77,0)
      orbit.position.set(8.9,7.4,14.8)
    }else if(id==='ballast'){
      controls.minDistance=6
      controls.maxDistance=portrait?17:12
      controls.maxPolarAngle=1.57
      controls.target.set(0,1.8,0)
      if(portrait)orbit.position.set(4.5,4,7.45)
      else orbit.position.set(1.55,3.26,7.57)
    }else if(id==='tide'){
      controls.minDistance=4
      controls.maxDistance=16
      controls.target.set(0,1.82,-5)
      orbit.position.set(4,2.78,9.85)
    }else if(id==='tank'){
      controls.minDistance=5.5
      controls.maxDistance=10
      controls.maxPolarAngle=1.51
      controls.target.set(0,1.55,0)
      orbit.position.set(2.23,2.92,6.83)
    }else if(id==='bath'){
      controls.minDistance=1.4
      controls.maxDistance=12
      controls.target.set(0,.15,-2)
      orbit.position.set(4,2.3,7)
    }else if(id==='dive'){
      controls.minDistance=1
      controls.maxDistance=18
      controls.maxPolarAngle=Math.PI*.76
      if(portrait){
        controls.target.set(.99,-3.36,-1.2)
        orbit.position.set(1.56,-6.14,5.36)
      }else{
        controls.target.set(-.67,-3.24,-2.1)
        orbit.position.set(1.56,-6.14,3.4)
      }
    }else if(id==='race'){
      raceTime=0
      controls.target.set(10.8,.57,11.3)
      orbit.position.set(5.3,1.69,18.94)
    }else if(id==='ice'){
      controls.target.set(0,.35,-3)
      controls.maxDistance=30
      orbit.position.set(6.8,2.52,10.65)
    }else if(id==='port'){
      controls.target.set(-1.1,3.17,-8)
      orbit.position.set(3.6,6.48,7.2)
    }else if(id==='rescue'){
      controls.target.set(0,.8,0)
      orbit.position.set(-16,5.4,-16)
    }else if(rescue){
      controls.target.set(0,2,0)
      orbit.position.set(12,6,18)
    }else if(id==='offshore'){
      controls.target.set(0,2,0)
      orbit.position.set(6,4,10)
    }else if(falls){
      controls.target.set(0,3.68,-1.27)
      orbit.position.set(5.4,2.95,15.21)
    }else if(id==='river'){
      controls.target.set(0,2,0)
      orbit.position.set(6,5.8,12)
    }else if(id==='surf'){
      controls.target.set(-1.13,1.16,.25)
      orbit.position.set(4.73,.94,3.94)
    }else orbit.position.set(9,5,14)
    orbit.position.sub(controls.target).multiplyScalar(id==='dive'||id==='bath'?1:framing).add(controls.target)
    controls.enabled=true
    controls.update()
  }
  function resize(id:StudyID,innerWidth:number,innerHeight:number){
    camera.aspect=innerWidth/Math.max(1,innerHeight)
    // Preserve room for the launch's full circuit on portrait screens.
    camera.fov=(id==='ice'?54:id==='night'?56:46)+20*Math.min(1,Math.max(0,(1.25-camera.aspect)/.8))
    const halfWidth=16.64*camera.aspect*Math.tan(camera.fov*Math.PI/360)
    // Pulling back through the near bank puts trees or the dry beach
    // between the lens and the water on tall displays.
    const limit=camera.aspect>=1?2.6:id==='coast'?1:id==='river'?1.14:id==='flats'?1.33:2.6
    const scale=Math.min(limit,Math.max(1,10.65/halfWidth))
    if(id!=='dive'&&id!=='bath')orbit.position.sub(controls.target).multiplyScalar(scale/framing).add(controls.target)
    orbit.aspect=camera.aspect
    orbit.fov=camera.fov
    framing=scale
    camera.updateProjectionMatrix()
    orbit.updateProjectionMatrix()
  }
  function place(id:StudyID,mode:string,runtime:Pick<Runtime,'cameraFloor'|'boat'|'time'|'pilot'|'focus'|'heading'>&Partial<Pick<Runtime,'elevation'|'waterSettings'|'placeCamera'>>,phaseOffset=0){
    if(id==='dive'){
      const fov=mode==='orbit'?Math.max(71,orbit.fov):orbit.fov
      if(camera.fov!==fov){camera.fov=fov;camera.updateProjectionMatrix()}
    }
    const boat=runtime.boat()
    controls.enabled=mode==='orbit'
    const hub=runtime.focus?.()
    if(runtime.placeCamera)return runtime.placeCamera(camera,mode,orbit,framing)
    if(id==='storm'&&boat&&runtime.heading){
      const {x,z}=boat,a=runtime.heading(),u=Math.sin(a),v=Math.cos(a)
      const k=Math.min(1.95,framing),p=camera.position
      if(mode==='orbit'){controls.update();p.copy(orbit.position);p.x+=x;p.z+=z}
      else if(mode==='aerial')p.set(x+1,31*k,z+6)
      else{
        const side=mode==='low'?4.5:3.26,back=mode==='low'?3:5.31
        p.set(x-k*(u*back+v*side),mode==='low'?.83:1.47,z+k*(u*side-v*back))
      }
      p.y=Math.max(p.y,runtime.cameraFloor(p.x,p.z))
      camera.lookAt(x+u*1.3,.85+.35*(runtime.elevation?.(x,z)??0),z+v*1.3)
    }else if(id==='flats'&&mode!=='orbit'){
      if(mode==='aerial'){
        camera.position.set(0,34,0)
        camera.lookAt(0,0,-9)
      }else if(mode==='low'){
        camera.position.set(4,2.15,-3)
        camera.lookAt(0,.86,-12)
      }else{
        camera.position.set(4+4*Math.sin(.12*runtime.time),4,1)
        camera.lookAt(-2,.58,-14)
      }
    }else if(id==='cargo'&&hub){
      if(mode==='orbit'){
        orbit.position.sub(controls.target)
        controls.target.set(hub.x+.68,.18,hub.z-.86)
        orbit.position.add(controls.target)
        controls.update()
        camera.position.copy(orbit.position)
        camera.position.y=Math.max(camera.position.y,runtime.cameraFloor(camera.position.x,camera.position.z))
        camera.lookAt(controls.target)
      }else if(mode==='aerial'){
        camera.position.set(0,18,11)
        camera.lookAt(0,0,-9)
      }else if(mode==='follow'){
        const t=runtime.time
        const x=hub.x+2.66*Math.sin(.29*t)
        camera.position.set(x,Math.max(1.02,runtime.cameraFloor(x,hub.z+4.36)),hub.z+4.36)
        camera.lookAt(hub.x+.49,.22,hub.z-.75)
      }else{
        camera.position.set(.02,Math.max(1.31,runtime.cameraFloor(.02,8.12)),8.12)
        camera.lookAt(0,-.93,-2.9)
      }
    }else if(id==='coast'&&mode!=='orbit'){
      if(mode==='aerial'){
        camera.position.set(2,33,9)
        camera.lookAt(0,0,1)
      }else if(mode==='low'){
        camera.position.set(3.8,.79,6.2)
        camera.lookAt(-.9,.35,2.42)
      }else{
        const x=4+5*Math.sin(runtime.time*.15)
        camera.position.set(x,2.52,15.5)
        camera.lookAt(-5,.22,3)
      }
    }else if(id==='sail'&&boat){
      const {x,z,vx,vz}=boat
      const h=runtime.heading?.()??Math.atan2(vx,vz)
      const u=Math.sin(h),v=Math.cos(h)
      const k=Math.min(1.84,framing)
      const p=camera.position
      if(mode==='aerial')p.set(x+2,22*k,z-4)
      else if(mode==='low')p.set(x+6.41*k,1.02,z+5.77*k)
      else if(mode==='follow'){
        p.set(x+k*(-13*u+6.9*v),5.4,z-k*(13*v+6.9*u))
      }else{
        controls.update()
        const {x:dx,z:dz,y}=orbit.position
        p.set(x+dx*v+dz*u,y,z-dx*u+dz*v)
        p.y=Math.max(y,runtime.cameraFloor(p.x,p.z))
      }
      camera.lookAt(x,mode==='low'?1.27:mode==='orbit'?controls.target.y:4.18,z)
    }else if(id==='night'&&boat){
      const {x,z}=boat
      const p=camera.position
      const k=Math.min(1.7,framing)
      if(mode==='aerial')p.set(x+1,10*k,z+.35)
      else if(mode==='low')p.set(x+3.06*k,.57,z+4.09*k)
      else if(mode==='follow')p.set(x+3.43*k,1.2,z+4.62*k)
      else{
        controls.update()
        p.copy(orbit.position)
        p.x+=x
        p.z+=z
        p.y=Math.max(.49,p.y)
      }
      camera.lookAt(x,mode==='low'?.91:mode==='follow'?.7:1.06,z)
    }else if(id==='flume'&&mode!=='orbit'){
      const view=mode==='aerial'?views.aerial:mode==='low'?views.low:views.follow
      camera.position.set(...view.eye)
      camera.lookAt(...view.target)
    }else if(id==='surf'&&mode!=='aerial'&&mode!=='orbit'){
      const shot=barrelCamera(runtime.time+phaseOffset,mode)
      camera.position.set(shot.x,shot.y,shot.z)
      camera.lookAt(shot.aimX,shot.aimY,shot.aimZ)
    }else if(id==='ford'&&mode!=='orbit'&&hub){
      const {x,y,z}=hub
      if(mode==='aerial'){
        camera.position.set(x*.28,19,4)
        camera.lookAt(x*.45,0,z)
      }else if(mode==='follow'){
        const a=x+5.4*framing,b=z+4.3*framing
        camera.position.set(a,Math.max(y+1.79,runtime.cameraFloor(a,b)),b)
        camera.lookAt(x+.24,y+1.06,z)
      }else{
        camera.position.set(3.5,.82,4.5)
        camera.lookAt(x,y+.86,z)
      }
    }else if(id==='beacon'&&mode!=='orbit'){
      const a=runtime.time*.156-1.9
      if(mode==='aerial'){
        camera.position.set(4,43,-9)
        camera.lookAt(-1,0,0)
      }else if(mode==='follow'){
        camera.position.set(-2+24*framing*Math.sin(a),6.3+2.1*Math.sin(.5*a),24*framing*Math.cos(a))
        camera.lookAt(-2,7,0)
      }else{
        camera.position.set(8.4,3.34,-10.3)
        camera.lookAt(-2,3.7,-2.9)
      }
    }else if(id==='flood'&&mode!=='orbit'){
      const z=17-5*Math.log1p(Math.exp((17-(-12+4.62*runtime.time))/5))
      if(mode==='aerial'){
        camera.position.set(0,42,10)
        camera.lookAt(0,0,-2)
      }else if(mode==='follow'){
        camera.position.set(-2.84,2.63-.04*z,z)
        camera.lookAt(.68,1.04-.04*z,z-7.6)
      }else{
        camera.position.set(3.6,1.82,13.6)
        camera.lookAt(-1,.84,1)
      }
    }else if(id==='airlift'&&hub){
      const {x,y,z}=hub
      const p=camera.position,k=Math.max(1,framing*.78)
      const height=y*.474
      if(mode==='orbit'){
        orbit.position.sub(controls.target)
        controls.target.set(x,height,z)
        orbit.position.add(controls.target)
        controls.update()
        p.copy(orbit.position)
      }else if(mode==='aerial')p.set(x+3,35*k,z+7)
      else if(mode==='follow'){
        const a=.18+runtime.time*.25
        p.set(x+16*k*Math.sin(a),7.3+Math.sin(a)*3,z+16*k*Math.cos(a))
      }else p.set(x-4*k,1.35,z+15*k)
      p.y=Math.max(p.y,runtime.cameraFloor(p.x,p.z))
      camera.lookAt(x,mode==='aerial'?0:height,z)
    }else if(id==='ballast'&&mode!=='orbit'){
      const p=camera.position
      if(mode==='aerial')p.set(.2,11.5,1.8)
      else if(mode==='follow'){
        const angle=.82*Math.cos(runtime.time*.38)
        p.set(8.6*Math.sin(angle),3.75,8.6*Math.cos(angle))
      }else p.set(-2.4,1.63,6.8)
      camera.lookAt(0,1.8,0)
    }else if(id==='tide'&&mode!=='orbit'){
      const t=runtime.time
      const p=camera.position
      if(mode==='aerial'){
        p.set(2,24,3)
        camera.lookAt(0,0,-1)
      }else{
        const low=mode==='low'
        const x=low?-4.3:5.7*Math.cos(.27*t)
        const z=low?5.8:7.2+1.8*Math.sin(.27*t)
        p.set(x,low?1.48:Math.max(2.1,runtime.cameraFloor(x,z)),z)
        camera.lookAt(low?1:-1,low?.48:1.3,-3)
      }
    }else if(id==='tank'){
      const p=camera.position
      if(mode==='orbit'){
        controls.update()
        p.copy(orbit.position)
      }else if(mode==='aerial')p.set(.1,9,1)
      else if(mode==='follow'){
        const angle=.7*Math.cos(runtime.time*.49)
        p.set(7.7*Math.sin(angle),3.4,7.7*Math.cos(angle))
      }else p.set(1.75,2.29,5.89)
      camera.lookAt(mode==='low'?.51:0,mode==='low'?1.76:1.55,0)
    }else if(id==='bath'){
      const p=camera.position
      if(mode==='orbit'){
        controls.update()
        p.copy(orbit.position)
        p.x=Math.max(-5.7,Math.min(5.7,p.x))
        p.z=Math.max(-8.7,Math.min(8.7,p.z))
        p.y=Math.max(runtime.cameraFloor(p.x,p.z),Math.min(6.35,p.y))
        camera.lookAt(controls.target)
      }else if(mode==='jets'){
        p.set(-.38,1.12,1.15)
        camera.lookAt(-4.56,.89,-3.3)
      }else if(mode==='aerial'){
        p.set(.15,6.25,1.1)
        camera.lookAt(0,0,0)
      }else if(mode==='follow'){
        const a=runtime.time*.19
        p.set(4.3*Math.cos(a),2.2+1.54*Math.sin(2*a),7.5*Math.sin(a))
        p.y=Math.max(p.y,runtime.cameraFloor(p.x,p.z))
        camera.lookAt(0,.15,0)
      }else{
        p.set(-2.8,.42,5.8)
        camera.lookAt(.2,.78,-3)
      }
    }else if(id==='dive'&&mode==='manta'){
      const shot=mantaCamera(runtime.time+phaseOffset,camera.position)
      camera.lookAt(shot.target)
    }else if(id==='dive'&&mode==='breach'&&runtime.elevation){
      const v=breachView(runtime.time,runtime.elevation)
      camera.position.set(v.x,v.y,v.z)
      camera.lookAt(v.tx,v.ty,v.tz)
    }else if(id==='dive'&&mode!=='orbit'){
      if(mode==='follow'){
        const a=runtime.time*.26
        camera.position.set(1.54*Math.sin(a),-1.3+3.65*Math.cos(a),10*Math.cos(a*.5))
        camera.lookAt(-1,-1.5+Math.cos(a),camera.position.z-7)
      }else if(mode==='aerial'){
        camera.position.set(2,9,4)
        camera.lookAt(0,-4,0)
      }else {
        // Sight along the left shelf with sand in front and several
        // depths of coral behind it, clear of the swimming lane.
        camera.position.set(-1.2,-3.85,4)
        camera.lookAt(-4.3,-4.7,-1.8)
      }
    }else if(id==='ice'&&mode!=='orbit'){
      const p=camera.position
      if(mode==='aerial'){
        p.set(.1,31,3)
        camera.lookAt(0,0,0)
      }else if(mode==='low'){
        p.set(2.4,1.35,7.8)
        p.y=Math.max(p.y,runtime.cameraFloor(p.x,p.z))
        camera.lookAt(-1.2,.6,.7)
      }else{
        const a=runtime.time*.079
        p.set(12*Math.cos(a),3.6+1.9*Math.sin(a*2),14*Math.sin(a))
        p.y=Math.max(p.y,runtime.cameraFloor(p.x,p.z))
        camera.lookAt(0,.55,-1)
      }
    }else if(id==='port'&&mode!=='orbit'&&boat){
      const {x,z}=boat
      const p=camera.position
      if(mode==='low'){
        p.set(-.8,1.22,7.6)
        p.y=Math.max(p.y,runtime.cameraFloor(p.x,p.z))
        camera.lookAt(-1.8,1.38,-3)
      }else if(mode==='aerial'){
        p.set(4,27,5)
        camera.lookAt(-1,0,-4)
      }else{
        p.set(-.35,3.85,z+9)
        p.y=Math.max(p.y,runtime.cameraFloor(p.x,p.z))
        camera.lookAt(x,1.28,z)
      }
    }else if(id==='race'&&boat){
      const p=camera.position
      const phase=-.57*runtime.time,c=Math.cos(phase),s=Math.sin(phase)
      const {x,z,vx,vz}=boat,speed=Math.hypot(vx,vz)
      const u=speed?vx/speed:0,v=speed?vz/speed:1,k=Math.min(2,framing)
      if(mode==='orbit'){
        // Preserve orbit edits in a frame rotating with the racing line.
        const da=-.57*(runtime.time-raceTime)
        raceTime=runtime.time
        const q=orbit.position.sub(controls.target)
        q.set(q.x*Math.cos(da)-q.z*Math.sin(da),q.y,q.x*Math.sin(da)+q.z*Math.cos(da))
        controls.target.set(10.8*c-11.3*s,.57,10.8*s+11.3*c)
        orbit.position.add(controls.target)
        controls.update()
        p.copy(orbit.position)
        p.y=Math.max(p.y,runtime.cameraFloor(p.x,p.z))
        camera.lookAt(controls.target)
      }else if(mode==='aerial'){
        p.set(.15,49*k,1.5)
        camera.lookAt(0,0,0)
      }else{
        if(mode==='low')p.set(x+(5*u-6*v)*k,1.22,z+(5*v+6*u)*k)
        else p.set(x-(8*u+3*v)*k,2.65,z-(8*v-3*u)*k)
        p.y=Math.max(p.y,runtime.cameraFloor(p.x,p.z))
        camera.lookAt(x,.48,z)
      }
    }else if((id==='rescue'||id==='passage')&&boat){
      const {x,z,vx,vz}=boat
      const heave=runtime.waterSettings?.storm?boat.heave??0:0
      const speed=Math.hypot(vx,vz),heading=runtime.pilot?.pose?.heading??0
      const u=speed?vx/speed:Math.sin(heading),v=speed?vz/speed:Math.cos(heading)
      const k=Math.min(framing,1.8)
      const p=camera.position
      if(mode==='orbit'){
        if(id==='rescue'){
          // Orbit in heading space, looking aft of midships to include the wash.
          controls.update()
          const dx=orbit.position.x,dz=orbit.position.z
          const aft=Math.min(7/k,.29*Math.hypot(dx,dz))
          p.set(x+dx*v+(dz-aft)*u,orbit.position.y,z-dx*u+(dz-aft)*v)
          p.y=Math.max(p.y+heave,runtime.cameraFloor(p.x,p.z))
          camera.lookAt(x-aft*u,(runtime.waterSettings?.storm?2.4:.8)+heave,z-aft*v)
          return
        }
        // Translate both ends of the orbit so the user's view tracks the hull.
        orbit.position.sub(controls.target)
        controls.target.set(x,2,z)
        orbit.position.add(controls.target)
        controls.update()
        p.copy(orbit.position)
      }else if(mode==='aerial'){
        p.set(x,32*k,z+9)
      }else if(mode==='follow'){
        p.set(x-(17*u+8*v)*k,6,z-(17*v-8*u)*k)
      }else{
        p.set(x+(9*u-12*v)*k,1.7,z+(9*v+12*u)*k)
      }
      p.y=Math.max(p.y+heave,runtime.cameraFloor(p.x,p.z))
      camera.lookAt(x,heave+(mode==='low'?1.3:2),z)
    }else if(id==='offshore' && mode!=='orbit'){
      if(mode==='aerial'){
        camera.position.set(1,22,10)
        camera.lookAt(0,0,-8)
      }else{
        const t=mode==='follow'?6*Math.sin((runtime.time-5)/6):0
        const x=6-1.4*t,z=10-2.3*t
        const h=mode==='follow'?3.5:1.3
        const floor=runtime.cameraFloor(x,z)
        const ride=runtime.waterSettings?.storm?floor-1.28:0
        camera.position.set(x,Math.max(h+ride,floor),z)
        camera.lookAt(x-6,h+ride-1.25,z-10)
      }
    }else if(id==='river' && mode!=='orbit'){
      if(mode==='aerial'){
        camera.position.set(0,34,7)
        camera.lookAt(0,2,-2)
      }else {
        const z=mode==='follow'?17*Math.cos(.16*runtime.time):9
        const x=riverCenter(z)
        camera.position.set(x,Math.max(runtime.cameraFloor(x,z),2.45-3*z/64+(mode==='follow'?1.8:.8)),z)
        camera.lookAt(riverCenter(z-9),2.75-3*z/64,z-9)
      }
    }else if(id==='cascade' && mode!=='orbit'){
      if(mode==='follow'){
        const a=runtime.time*.22
        camera.position.set(7*Math.cos(a),7+5*Math.sin(a),10+3*Math.cos(a))
        camera.position.y=Math.max(camera.position.y,runtime.cameraFloor(camera.position.x,camera.position.z))
        camera.lookAt(0,4,-2)
      }else if(mode==='aerial'){
        camera.position.set(-2,24,3)
        camera.lookAt(0,3,-5)
      }else {
        camera.position.set(3,Math.max(1.55,runtime.cameraFloor(3,10)),10)
        camera.lookAt(0,3.1,0)
      }
    }else if(mode==='follow' && !boat){
      const x=8*Math.sin(.27*runtime.time)
      camera.position.set(x+6,2.15,5.1)
      camera.lookAt(x-1,1,.4)
    }else if(mode==='follow' && boat){
      const {x,z,vx,vz}=boat
      const pose=runtime.pilot?.pose
      const s=Math.hypot(vx,vz)
      const u=pose?Math.sin(pose.heading):s?vx/s:0
      const v=pose?Math.cos(pose.heading):s?vz/s:1
      // Narrower views trail the centerline. Preserve the tested clearance
      // to the headlands instead of pulling the chase camera farther back.
      const side=3.3*Math.min(1,Math.max(0,(camera.aspect-.35)/.61))
      const back=Math.sqrt(45.7-side*side)
      camera.position.set(x-back*u-side*v,2.5,z+side*u-back*v)
      if(pose){
        const eye=resolveChase(runtime.cameraFloor,camera.position,{x,y:.65,z})
        camera.position.set(eye.x,eye.y,eye.z)
      }
      camera.lookAt(x,.65,z)
    }else if(mode==='aerial'){
      camera.position.set(0,33*Math.max(1,framing*.6),1)
      camera.lookAt(0,0,-3)
    }else if(mode==='low'){
      const k=Math.min(1.8,framing)
      camera.position.set(6*k,Math.max(runtime.cameraFloor(6*k,9*k),1.45*k),9*k)
      camera.lookAt(0,.48,0)
    }else {
      controls.update()
      const p=camera.position.copy(orbit.position)
      // At gale strength ride nearer the swell, retaining the orbit pitch.
      const drop=id==='offshore'?1.15*Math.min(1,Math.max(0,((runtime.waterSettings?.windSpeed??0)-15)/6)):0
      const floor=runtime.cameraFloor(p.x,p.z)
      const ride=runtime.waterSettings?.storm?floor-1.28:0
      p.y=Math.max(p.y-drop+ride,floor)
      camera.lookAt(controls.target.x,controls.target.y-drop+ride,controls.target.z)
    }
  }
  return {reset,resize,place}
}
