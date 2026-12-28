import { Color, Vector3, type Scene } from 'three/webgpu'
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

export function createNight(scene:Scene,reflections:boolean,explore=false):Runtime{
  const start=nightRoute(0)
  const paddler=explore?createPaddler(start.x,start.z,Math.atan2(start.vx,start.vz)):undefined
  const boat=(t:number)=>paddler?.pose??nightRoute(t)
  const coast=createNightInlet(scene)
  const kayak=createKayak(scene)
  const lamp=new Vector3()
  const ocean=createOcean(scene,{style:'reef',size:385,lighting:'moonlight',swellScale:.22,
    foamHistory:true,plankton:true,reflections,hullSpray:false,windRipples:true,
    lamps:[{position:lamp,intensity:new Color(4.35,1.47,.25)}]})
  ocean.simulation.setHullScale(.58)
  ocean.spray.material.color.setRGB(.13,.76,1.58)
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
      ocean.update(renderer,ocean.time,{spray,foam})
    },
    cameraFloor:()=>.41,elevation:ocean.elevation,splash:ocean.splash,
    grid:ocean.simulation.size,transmission:false,reflections,
    dispose(){kayak.dispose();coast.dispose();ocean.dispose()},
  }
}
