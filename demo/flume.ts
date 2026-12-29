import { wgslFn } from 'three/tsl'
import { Color, type Node, type Scene } from 'three/webgpu'
import { createParticleCaustics } from '../src/particles/caustics'
import { createGridField } from '../src/particles/flip'
import { createParticleField } from '../src/particles/field'
import { createParticleRenderer } from '../src/particles/renderer'
import { createParticleView, laboratorySky } from './particle-view'
import { createFlumeLab, flumePlan, flumeSun, type FlumeLayout } from './flume-lab'
import type { Runtime } from './runtime'

// Two submerged slot jets recirculate the original charge. Ramp the
// pump over several solver ticks, then let the displaced sheet fly
// ballistically. Opposite strokes overlap as the previous crown falls.
const stroke=wgslFn(`fn flumeStroke(p:vec3f,v:vec3f,t:f32)->vec3f{
  let side=sign(p.x);
  let phase=fract((t-.82)/1.91+select(0.,.5,side>0.))*1.91;
  let pulse=smoothstep(0.,.09,phase)*(1.-smoothstep(.37,.53,phase))*smoothstep(.82,.99,t);
  let lateral=p.z-.31*sin(3.5*t+side);
  let slot=vec3f((abs(p.x)-1.89)/.56,(p.y-1.12)/.37,lateral/1.32);
  let flow=1.-smoothstep(.38,1.,dot(slot,slot));
  let jet=vec3f(-side*4.3,6.3+.72*sin(lateral*5.+t*7.),1.16*lateral);
  return (jet-v)*(61.*flow*pulse);
}`)

export function flumeExperiment(layout?:FlumeLayout,spacing?:number,anisotropy=true){
  const plan=flumePlan(layout,spacing)
  // Fit an even number of layers between the two long panes.
  if(spacing===undefined)plan.spacing=3.4/66
  const options={...plan,anisotropy,
    acceleration:(p:Node<'vec3'>,v:Node<'vec3'>,t:Node<'float'>)=>stroke(p,v,t) as Node<'vec3'>}
  const field=spacing===undefined?createGridField(options):createParticleField(options)
  return {field,plan}
}

export function createFlume(scene:Scene,layout?:FlumeLayout,spacing?:number,anisotropy=true):Runtime{
  const {field,plan}=flumeExperiment(layout,spacing,anisotropy)
  const light=createParticleCaustics(field.positions,{spacing:field.spacing,...plan.domain})
  const lab=createFlumeLab(scene,plan,light.sample)
  const surface=createParticleView(scene,field,flumeSun,(positions,options)=>
    createParticleRenderer(positions,{...options,velocities:field.velocities,
      glass:spacing===undefined?{...plan.domain,get time(){return field.time}}:undefined,
      microbubbles:'spray',lighting:{
        environment:spacing===undefined?laboratorySky(true):undefined,
        foam:spacing===undefined?.34:.64,absorption:new Color(.31,.092,.064),scattering:new Color(.009,.039,.055),
      }}))
  let previous=-1
  return {
    get time(){return field.time},
    boat:()=>null,
    step(renderer,dt){field.step(renderer,dt)},
    update(){},
    renderSpheres:surface.renderSpheres,
    render(renderer,camera){
      if(field.time!==previous){
        field.updateEllipsoids(renderer)
        light.update(renderer,0,{direction:flumeSun})
        previous=field.time
      }
      surface.render(renderer,scene,camera)
    },
    cameraFloor:()=>.2,elevation:()=>0,splash(){},
    grid:field.count,transmission:true,reflections:true,
    dispose(){lab.dispose();light.dispose();surface.dispose();field.dispose()},
  }
}
