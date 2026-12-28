import { createSpray } from '../src/spray'
import type {Scene} from 'three/webgpu'
import {uniform} from 'three/tsl'
import {createBluewater,createSpectralProbe,createInteractionField} from '../src'
import {createRotorSpray} from '../src/ocean/rotor-spray'
import {createHelicopter} from './helicopter'
import {createHoverCourse} from './hover-course'
import type {Runtime} from './runtime'

export function createAirlift(scene:Scene,reflections:boolean):Runtime{
  const pool=createInteractionField({moving:true,foamHistory:true,downwash:true,size:257,style:'storm',swellScale:0})
  const aircraft=createHelicopter(scene)
  const wind={windSpeed:7,direction:Math.PI/2-.8}
  const sea=createBluewater(scene,{interaction:pool,sky:'sunset',reflections,shadow:aircraft.shadow,
    ...wind,fetch:125000,choppiness:1.2})
  const veil=createRotorSpray(scene,sea,{...wind,interaction:pool})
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
    grid:[256,256],transmission:false,reflections,
    dispose(){veil.dispose();spray.dispose();aircraft.dispose();sea.dispose();pool.dispose()},
  }
}
