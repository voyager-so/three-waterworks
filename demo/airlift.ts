import { createSpray } from '../src/spray'
import type {Scene} from 'three/webgpu'
import {uniform} from 'three/tsl'
import {createBluewater,createSpectralProbe,createInteractionField} from '../src'
import {createRotorSpray} from '../src/ocean/rotor-spray'
import {createHelicopter} from './helicopter'
import {createHoverCourse} from './hover-course'
import type {Runtime} from './runtime'

export function createAirlift(scene:Scene,reflections:boolean,high=true):Runtime{
  const size=high?256:128
  const pool=createInteractionField({moving:true,foamHistory:true,downwash:true,size:high?257:193,style:'storm',swellScale:0})
  const aircraft=createHelicopter(scene)
  const wind={windSpeed:7,direction:Math.PI/2-.8}
  const sea=createBluewater(scene,{interaction:pool,size,sky:'sunset',reflections,shadow:aircraft.shadow,
    meshDensity:high?8:reflections?4:2,...wind,fetch:125000,choppiness:1.2})
  const veil=createRotorSpray(scene,sea,{...wind,interaction:pool})
  // Move the 60 m sky dome behind the visible sea (camera far = 1100 m).
  sea.sky.mesh.geometry.scale(16,16,16)
  sea.sky.mesh.renderOrder=1000
  // The vessel mirror uses opaque depth for coverage. Airborne mist
  // writes no depth, and the water already shades the reflected sky.
  const before=scene.onBeforeRender,after=scene.onAfterRender
  const hidden=[sea.sky.mesh,...veil.objects]
  const restore:typeof hidden=[]
  if(reflections){
    scene.onBeforeRender=function(renderer,view,camera,...args){
      before.call(this,renderer,view,camera,...args)
      if(camera.position.y<0)for(const mesh of hidden)if(mesh.visible){
        restore.push(mesh)
        mesh.visible=false
      }
    }
    scene.onAfterRender=function(renderer,view,camera,...args){
      for(const mesh of restore)mesh.visible=true
      restore.length=0
      after.call(this,renderer,view,camera,...args)
    }
  }
  const probe=createSpectralProbe(sea.waves.bands.map(b=>b.spectrum),{maxModes:1024})
  const clock=uniform(0)
  const elevation=(x:number,z:number)=>probe.sample(x,z,clock.value).height
  const spray=createSpray(clock,{style:'storm',capacity:4096,elevation,swellScale:0})
  scene.add(spray.mesh)
  const course=createHoverCourse()
  let pose=course.advance(0,0,1)
  return {
    get time(){return clock.value},
    boat:()=>null,
    focus:()=>pose.hub,
    step(renderer,dt,wake,lever){
      dt=Math.min(.05,dt)
      clock.value+=dt
      pose=course.advance(clock.value,dt,lever)
      const {x,z,vx,vz,hub}=pose
      pool.follow(renderer,x,z)
      pool.setDownwash(wake?{x,z,vx,vz,height:hub.y,radius:6.7}:null)
      pool.step(renderer,dt)
      spray.step(renderer,dt,{boat:null})
    },
    weather(renderer,style){sea.sky.update(renderer,clock.value,{style})},
    prepare(renderer,_camera,enabled){
      sea.update(renderer,clock.value,{spray:enabled})
      aircraft.update(clock.value,pose.hub,pose.heading,pose.length,sea.sky.sun.value)
      veil.update(renderer,clock.value,{enabled})
    },
    update(_renderer,_offset,enabled,foam){
      sea.foam.value=foam
      spray.mesh.visible=enabled
    },
    render(renderer,camera){
      sea.prepare(renderer,camera)
      renderer.render(scene,camera)
    },
    cameraFloor:(x,z)=>Math.max(.7,elevation(x,z)+.6),
    elevation,
    splash(x,z,strength){
      pool.splash(x,z,strength)
      spray.splash(x,z,strength)
    },
    grid:[size,size],transmission:false,reflections,
    dispose(){
      scene.onBeforeRender=before
      scene.onAfterRender=after
      veil.dispose();spray.dispose();aircraft.dispose();sea.dispose();pool.dispose()
    },
  }
}
