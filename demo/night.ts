import { Color, Vector3, type Node, type Scene } from 'three/webgpu'
import {uniform,wgslFn} from 'three/tsl'
import {fullResolution} from './dive-quality'
import {nightLights} from './night-light'
import { createOcean } from '../src'
import { createNightInlet } from './night-inlet'
import { createPaddler } from './explore/paddle'
import { createKayak } from './kayak'
import type { Runtime } from './runtime'

/** A long, gentle turn keeps the paddle path inside the wake patch. */
export function nightRoute(time:number){
  const angle=.21*time-.25
  const u=Math.cos(angle),v=-Math.sin(angle)
  return {x:-10*v,z:10*u,vx:2.1*u,vz:2.1*v}
}

export function createNight(scene:Scene,reflections:boolean,explore=false,high=true):Runtime{
  const start=nightRoute(0)
  const paddler=explore?createPaddler(start.x,start.z,Math.atan2(start.vx,start.vz)):undefined
  const boat=(t:number)=>paddler?.pose??nightRoute(t)
  const coast=createNightInlet(scene)
  const kayak=createKayak(scene)
  const lamp=new Vector3()
  // Match the inverse-square key on the kayak itself.
  const lamps=[{position:lamp,intensity:new Color(.92,.362,.077)}]
  const paths=fullResolution(reflections)?nightLights(lamps,kayak.root,new Vector3(.36,.17,2.12),undefined,high?512:256):null
  const ocean=createOcean(scene,{style:'reef',size:high?385:257,meshDensity:high?4:reflections?3:2,lighting:'moonlight',swellScale:.22,
    foamHistory:true,plankton:true,reflections,hullSpray:false,windRipples:true,
    lamps:paths?.lamps??lamps})
  // Keep the UI multiplier separate from the emitted radiance.
  const emission=ocean.glow,flashScale=.055
  ocean.glow=uniform(1)
  emission.onRenderUpdate(()=>ocean.glow.value*flashScale)
  // At moonlight levels the darkest water loses colour discrimination.
  // Lift the toe without introducing light into unlit pixels.
  const mesopic=wgslFn(`fn mesopic(c:vec3f)->vec3f{
    let y=dot(c,vec3f(.2126,.7152,.0722));
    let shadow=.012/(.012+y);
    return mix(c,vec3f(y),.65*shadow)*(1.+.79*shadow);
  }`)
  const material=ocean.mesh.material
  material.colorNode=mesopic(material.colorNode!) as Node<'vec3'>
  ocean.simulation.setHullScale(.58)
  const tip=new Vector3()
  const submerged=[false,false]
  let carry=0,tick=0
  function animate(t:number,wake:boolean){
    const {x,z,vx,vz}=boat(t)
    const u=paddler?Math.sin(paddler.pose.heading):vx/2.1
    const v=paddler?Math.cos(paddler.pose.heading):vz/2.1
    const h=(a:number,b:number)=>ocean.elevation(x+a*u+b*v,z+a*v-b*u)
    const bow=h(1.64,0),stern=h(-1.64,0),port=h(0,-.34),starboard=h(0,.34)
    const pitch=Math.atan2(stern-bow,3.28)
    const phase=paddler?.phase??t,reach=paddler?.reach??1
    const roll=Math.atan2(starboard-port,.68)-.038*reach*Math.cos(phase*Math.PI*1.25)
    kayak.root.position.set(x,(bow+stern+port+starboard)*.25,z)
    kayak.root.rotation.set(pitch,Math.atan2(u,v),roll,'YXZ')
    kayak.update(phase,reach)
    lamp.setFromMatrixPosition(kayak.lamp.matrixWorld)
    for(let i=0;i<2;i++){
      tip.setFromMatrixPosition(kayak.blades[i].matrixWorld)
      const depth=ocean.elevation(tip.x,tip.z)-tip.y
      const wet=depth>0
      if(wake&&wet){
        // The blade pushes water aft and slightly away from the keel.
        const pull=paddler&&paddler.input.throttle<0?-1:1
        const out=i===1?.36:-.36
        ocean.simulation.stroke(tip.x,tip.z,-u*pull+v*out,-v*pull-u*out,.13*Math.min(1,depth/.17))
      }
      if(wake&&wet!==submerged[i])ocean.splash(tip.x,tip.z,wet?.058:.11,{disturbance:false})
      submerged[i]=wet
    }
  }
  animate(0,false)
  return {
    ocean,get time(){return ocean.time},boat:()=>boat(ocean.time),
    pilot:paddler?{input:paddler.input,pose:paddler.pose,engage(){}}:undefined,
    step(renderer,dt,wake){
      carry+=Math.min(.05,dt)*60
      while(carry>=1-1e-9){
        carry--
        const t=++tick/60
        paddler?.tick()
        animate(t,wake)
        ocean.step(renderer,1/60,{boat:wake?boat(t):null})
      }
    },
    update(renderer,_phase,spray,foam){
      const flash=ocean.glow.value*flashScale
      ocean.spray.material.color.setRGB(.045+.13*flash,.07+.76*flash,.1+1.58*flash)
      paths?.update(renderer,ocean.time)
      ocean.update(renderer,ocean.time,{spray,foam})
    },
    cameraFloor:()=>.41,elevation:ocean.elevation,splash:ocean.splash,
    grid:ocean.simulation.size,transmission:false,reflections,
    dispose(){paths?.dispose();kayak.dispose();coast.dispose();ocean.dispose()},
  }
}
