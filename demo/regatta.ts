import { Mesh, type Node, type Scene } from 'three/webgpu'
import { reference, uniform } from 'three/tsl'
import type { BoatState, HelmPose, createHullContact } from '../src'
import { clearanceMap } from './assets-camera'
import { buildHeadlands, gateMarks, sprintMarks, raceBuoy } from './regatta-course'
import { raceBoat, raceContact, raceDriver, racePaint } from './regatta-hulls'

const rate=.57
export const lap=2*Math.PI/rate

// Three interleaved racing lines. Each pair crosses four times per lap,
// staggered in time. Velocity is the derivative of this exact polar path.
export function raceFleet(t:number):BoatState[]{
  const phase=.18-rate*(t%lap)
  return [0,1,2].map(i=>{
    const a=phase+i*.42
    const bend=2*a+i*2*Math.PI/3-.6
    const r=15.7+2.25*Math.sin(bend)
    const dr=-4.5*rate*Math.cos(bend)
    const c=Math.cos(a),s=Math.sin(a)
    return {x:r*c,z:r*s,vx:c*dr+s*r*rate,vz:s*dr-c*r*rate}
  })
}

export function createRegatta(scene:Scene,solo=false,contact?:ReturnType<typeof createHullContact>,detailed=false){
  const time=uniform(0),paint=racePaint(time)
  const pilots:Mesh[]=[]
  const racers=(solo?[2]:[0,1,2]).map(i=>{
    const hull=new Mesh(raceBoat(i,detailed),paint)
    if(detailed){
      const driver=new Mesh(raceDriver(i),paint)
      driver.name='Driver'
      driver.userData.hullContact=-1
      pilots.push(driver)
      hull.add(driver)
    }
    hull.name='Sprint '+[7,23,51][i]
    return hull
  })
  const lines=racers.map(racer=>{
    const line=contact?.add(racer,raceContact)
    racer.userData.hullContact=line?.id??-1
    return line
  })
  if(contact&&!detailed)paint.colorNode=contact.paint(paint.colorNode as Node<'vec3'>,
    reference('userData.hullContact','float',null) as Node<'float'>)
  const gates=solo?sprintMarks:gateMarks
  const marks=gates.map(({x,z,flag})=>{
    const mark=new Mesh(raceBuoy(flag),paint)
    mark.position.set(x,0,z)
    mark.name='Race gate'
    mark.userData.hullContact=-1
    return mark
  })
  const coast=buildHeadlands(solo,detailed)
  const floor=clearanceMap(coast.geometry,.94,solo?136:48)
  const meshes=[...racers,...marks,coast]
  scene.add(...meshes)
  let disposed=false
  function update(t:number,sampleHeight:(x:number,z:number)=>number,driver?:HelmPose){
    if(disposed)throw Error('Regatta disposed')
    time.value=t
    const boats=driver?[driver]:raceFleet(t)
    for(let i=0;i<racers.length;i++){
      const {x,z,vx,vz}=boats[i]
      lines[i]?.motion({x:vx,z:vz})
      const speed=Math.hypot(vx,vz)
      const heading=driver?.heading??Math.atan2(vx,vz)
      const u=driver?Math.sin(heading):vx/speed,v=driver?Math.cos(heading):vz/speed
      const fore=sampleHeight(x+1.55*u,z+1.55*v),aft=sampleHeight(x-1.55*u,z-1.55*v)
      const right=sampleHeight(x+.65*v,z-.65*u),left=sampleHeight(x-.65*v,z+.65*u)
      // Project the second derivative of the polar course onto the
      // hull's transverse axis. The pilot provides the yaw rate directly.
      const radius=Math.max(.01,Math.hypot(x,z))
      const radial=(vx*x+vz*z)/radius
      const turn=driver?driver.yawRate*speed:
        (rate**3*radius*(5*radius-4*15.7)+2*rate*radial*radial)/speed
      const bank=.52*Math.atan2(turn,9.81)
      // High Froude numbers shift lift toward the stern. The forward
      // pad unloads as the crest passes under the centre of pressure.
      const plane=Math.min(1,(speed/9)**2)
      const pad=sampleHeight(x-.58*u,z-.58*v)
      const crest=pad-(.69*aft+.31*fore)
      const skip=plane*Math.min(.16,Math.max(0,.92*crest))
      const trim=.028+.056*plane+.27*skip
      const root=racers[i]
      root.position.set(x,.125*(fore+aft)+.25*(left+right+pad)+.022+.048*plane+skip,z)
      root.rotation.set(-trim-Math.atan2(fore-aft,3.1)*.76,heading,
        Math.atan2(right-left,1.3)*.58-bank,'YXZ')
      const pilot=pilots[i]
      if(pilot){
        // Pivot at wheel height so the hands stay on the rim.
        const lean=-.74*bank-.37*root.rotation.z+.032*Math.sin(4*t+i)
        pilot.rotation.z=lean
        pilot.position.set(.76*Math.sin(lean),.76*(1-Math.cos(lean)),0)
      }
    }
    for(const mark of marks){
      const {x,z}=mark.position
      mark.position.y=sampleHeight(x,z)
      mark.rotation.z=Math.atan(sampleHeight(x+.29,z)-sampleHeight(x-.29,z))
    }
  }
  update(0,()=>0)
  return {
    boats:raceFleet,update,racers,paint,time,
    cameraFloor(x:number,z:number){
      let height=floor(x,z)
      // The solo camera samples its entire sight line back to its own hull.
      if(!solo)for(const item of racers){
        const p=item.position
        height=Math.max(height,Math.min(2.1,4.7-Math.hypot(x-p.x,z-p.z)))
      }
      for(const m of gates){
        height=Math.max(height,Math.min(2.55,3.8-Math.hypot(x-m.x,z-m.z)))
      }
      return height
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const mesh of meshes){
        mesh.removeFromParent()
        mesh.geometry.dispose()
      }
      for(const pilot of pilots)pilot.geometry.dispose()
      paint.dispose()
      coast.material.dispose()
    },
  }
}
