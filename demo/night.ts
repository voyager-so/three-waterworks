import { Color, Vector3, type Node, type Scene } from 'three/webgpu'
import {cameraPosition,positionWorld,uniform,wgslFn} from 'three/tsl'
import {fullResolution} from './dive-quality'
import {panorama} from './panorama'
import {bladeSparks} from './night-sparks'
import {nightLights,villageLight} from './night-light'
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
  const sparks=high?bladeSparks(scene):null
  const clouds=panorama('day',new Vector3(-.55,.36,-.74),[.016,.037,.083],high)
  const lamp=new Vector3()
  // Match the inverse-square key on the kayak itself.
  const lamps=[{position:lamp,intensity:new Color(.92,.362,.077)}]
  const paths=fullResolution(reflections)?nightLights(lamps,kayak.root,new Vector3(.36,.17,2.12),undefined,high?512:256):null
  const ocean=createOcean(scene,{style:'reef',size:high?385:257,meshDensity:high?4:reflections?3:2,lighting:'moonlight',swellScale:.22,
    foamHistory:true,plankton:true,reflections,hullSpray:false,windRipples:true,
    lamps:paths?.lamps??lamps})
  // Keep the UI multiplier separate from the emitted radiance.
  const emission=ocean.glow,flashScale=.36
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
  if(clouds){
    const sky=ocean.sky.material
    const moonlit=wgslFn(`fn lunarClouds(ray:vec3f,sky:vec3f,night:vec3f)->vec3f{
      let moon=distance(ray,normalize(vec3f(-.55,.36,-.74)));
      let veil=smoothstep(.018,.126,ray.y)*smoothstep(.0055,.012,moon);
      return night*.78+sky*veil;
    }`)
    const view=positionWorld.sub(cameraPosition).normalize()
    sky.colorNode=moonlit(view,clouds.background,sky.colorNode!) as Node<'vec3'>
  }
  material.colorNode=mesopic(material.colorNode!) as Node<'vec3'>
  if(high){
    // Sparse colonies on steep wind ripples flash separately from the
    // slower, transported light in the interaction grid.
    const flare=wgslFn(`fn subsurfaceLamp(p:vec3f,lamp:vec3f,n:vec3f,glow:f32)->vec3f{
      let d=distance(p,lamp);
      let uv=p.xz*9.7;
      let cell=floor(uv);
      let k=fract(sin(dot(cell,vec2f(.414,4.714)))*781.13);
      let q=fract(uv)-vec2f(k,.2+.56*fract(37.*k));
      let blur=.004+.19*dot(fwidth(uv),fwidth(uv));
      let spark=exp(-dot(q,q)/blur)*(.004/blur);
      let population=.47+.28*sin(.78*p.x-.69*p.z)+.25*sin(1.73*p.z+.35*p.x);
      let bloom=smoothstep(.53,.93,population)*smoothstep(.042,.145,length(n.xz));
      let foam=vec3f(.002,.23,.98)*bloom*(.049+spark)*glow;
      return vec3f(.32,.147,.027)*exp(-2.8*d)/(.18+d*d)+foam;
    }`)
    const local=flare(positionWorld,uniform(lamp),ocean.opticalNormal,ocean.glow) as Node<'vec3'>
    material.colorNode=material.colorNode.add(local).add(villageLight(coast.windows,ocean.opticalNormal))
  }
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
        sparks?.shed(tip,u,v,i===1?1:-1)
        ocean.simulation.stroke(tip.x,tip.z,-u*pull+v*out,-v*pull-u*out,.13*Math.min(1,depth/.17))
      }
      if(wake&&wet!==submerged[i])ocean.splash(tip.x,tip.z,wet?.058:.11,{disturbance:false})
      submerged[i]=wet
    }
    sparks?.step(t)
  }
  animate(0,false)
  return {
    ocean,ready:Promise.all([coast.ready,clouds?.ready]).then(()=>{}),get time(){return ocean.time},boat:()=>boat(ocean.time),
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
      coast.update(ocean.time)
      clouds?.update(ocean.time)
      sparks?.update(spray?ocean.glow.value:0)
      paths?.update(renderer,ocean.time)
      ocean.update(renderer,ocean.time,{spray,foam})
    },
    cameraFloor:()=>.41,elevation:ocean.elevation,splash:ocean.splash,
    grid:ocean.simulation.size,transmission:false,reflections,
    dispose(){clouds?.dispose();sparks?.dispose();paths?.dispose();kayak.dispose();coast.dispose();ocean.dispose()},
  }
}
