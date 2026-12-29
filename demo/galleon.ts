import {FrontSide, Vector3, type Mesh, type MeshBasicNodeMaterial, type Node, type Scene} from 'three/webgpu'
import {cameraPosition, mix, positionGeometry, positionWorld, uniform, uv, vec4, wgslFn} from 'three/tsl'
import {bluewaterPreset,createBluewater} from '../src'
import {createGalleonMotion,speed} from './galleon-motion'
import {greenWater} from './galleon-deck'
import {squall} from './galleon-rain'
import {stormRig} from './galleon-rig'
import {createWatch} from './galleon-crew'
import {rigShadow} from './galleon-shadow'
import {shipSpray} from './galleon-spray'
import {shipWake} from './galleon-wake'
import {shipModel} from './galleon-model'
import {panorama} from './panorama'
import type {Runtime} from './runtime'

const cut=wgslFn(`fn dryDeck(p:vec3f)->bool{
  let halfBeam=4.-.025*max(0.,-p.z-5.)*max(0.,-p.z-5.)-.086*max(0.,p.z-8.)*max(0.,p.z-8.);
  return abs(p.x)>halfBeam || p.z< -15. || p.z>13.85 || p.y< -2.4 || p.y>4.;
}`)

// A breaking wave has both diffuse pockets and fine streaks in the
// same draw. Keep the streaks sharp. Integrate the broad pockets into
// the foam beneath them instead of adding a second layer of white.
const veil=wgslFn(`fn sprayCoverage(p:vec3f,st:vec2f,eye:vec3f)->f32{
  let width=length(dpdx(p))/max(.000001,length(dpdx(st)));
  let coarse=smoothstep(.04,.19,width);
  let front=1.-smoothstep(21.,58.,length(eye-p));
  return mix(.94,.38-.28*front,coarse);
}`)

// The split in the cloud base and its sun path share an azimuth.
// Forward scatter brightens the trailing edge of the rain curtain.
const breakLight=wgslFn(`fn galeBreak(ray:vec3f,sun:vec3f,deck:vec3f,cloud:vec3f,t:f32)->vec3f{
  let axis=normalize(vec2f(-sun.z,sun.x));
  let bearing=dot(ray.xz,axis);
  let angle=length(ray-sun);
  let gap=exp(-39.*angle*angle);
  let shaft=bearing-.36*(sun.y-ray.y)+.014*sin(t*.41);
  let dust=exp(-1560.*shaft*shaft)+.37*exp(-470.*shaft*shaft);
  let rain=smoothstep(-.05,.035,ray.y)*(1.-smoothstep(.1,.19,ray.y));
  let high=smoothstep(.03,.41,ray.y);
  let sky=mix(deck,cloud,.39+.37*high);
  let contrast=sky*(.52+.46*smoothstep(.076,.42,sky.g));
  let haze=vec3f(.93,.94,.87)*(gap*(.31+1.14*dust*rain)+4.*exp(-1330.*angle*angle));
  return contrast+haze;
}`)

const path=wgslFn(`fn galePath(p:vec3f,sun:vec3f,t:f32,sea:vec3f)->vec3f{
  let axis=normalize(vec2f(-sun.z,sun.x));
  let delta=p.xz-vec2f(0.,5.4)*t;
  let crosswind=dot(delta,axis)-11.-19.*sin(.33*t-1.74)+1.9*sin(.12*delta.y+.93*t);
  let range=dot(delta,sun.xz);
  let stripe=exp(-.009*crosswind*crosswind-.00018*range*range);
  let ray=stripe*(.35+.65*smoothstep(.025,.21,sea.g));
  return sea*(.85+1.74*ray)+vec3f(.124,.139,.114)*ray;
}`)

export function createGalleon(scene:Scene,high:boolean):Runtime{
  const preset=bluewaterPreset('gale',high?'high':'medium')
  const sea=createBluewater(scene,{...preset,direction:1.07,swell:{...preset.swell!,direction:-1.18},reflections:false})
  const motion=createGalleonMotion(sea)
  const {root,elevation}=motion
  const local=uniform(motion.inverse).mul(vec4(positionWorld,1)).xyz
  sea.mesh.material.maskNode=cut(local) as Node<'bool'>
  sea.mesh.material.side=FrontSide
  // Breaking lips and air are separate draws from the ocean. Clip
  // these too, leaving the shallow deck flow in charge inside the rail.
  for(const name of ['Overturning gale crests','Crest spindrift','Crest droplets']){
    const layer=scene.getObjectByName(name) as Mesh|undefined
    if(!layer)continue
    const material=layer.material as MeshBasicNodeMaterial
    material.maskNode=sea.mesh.material.maskNode
    if(name==='Crest droplets'){
      material.opacityNode=(material.opacityNode as Node<'float'>).mul(veil(positionWorld,uv(),cameraPosition) as Node<'float'>)
    }
  }
  scene.add(root)
  const deck=greenWater(root,sea)
  const rig=stormRig(root)
  const shadow=high?rigShadow(root):undefined
  const crew=createWatch(root,sea.sky.sun,sea.sky.sunColor,shadow?.light)
  const model=shipModel(root,sea,shadow?.light)
  const sprayField=shipSpray(scene,sea,motion,high)
  const wash=shipWake(sea,motion,preset.meshDensity!)
  // Keep diffuse skylight as swells cross the rig's moving shadow.
  if(shadow)sea.mesh.material.colorNode=sea.mesh.material.colorNode!.mul(shadow.light.mul(.36).add(.64))
  const rain=high?squall(scene,sea.sky.sun,sea.sky.sunColor):undefined
  let wake=true
  const sun=new Vector3(-.633,.171,-.755).normalize()
  const day=new Vector3(-.68,.58,-.72).normalize()
  const late=new Vector3(-.58,.114,-.81).normalize()
  const clouds=panorama('overcast',sun,[.094,.125,.154],high)
  const gold=panorama('dusk',late,[1.19,.59,.33],high)
  const sunset=uniform(0)
  if(clouds&&gold){
    const material=sea.sky.mesh.material
    // Fill only the uncovered sky after the opaque ship and waves.
    sea.sky.mesh.renderOrder=10
    material.positionNode=positionGeometry.mul(16).add(cameraPosition)
    const original=material.colorNode as Node<'vec3'>
    const ray=positionWorld.sub(cameraPosition).normalize()
    const gale=breakLight(ray,sea.sky.sun,original,clouds.background,model.time) as Node<'vec3'>
    const squall=mix(original,gale,sea.sky.storm)
    const water=sea.mesh.material
    const ocean=water.colorNode as Node<'vec3'>
    const lit=path(positionWorld,sea.sky.sun,model.time,ocean) as Node<'vec3'>
    water.colorNode=mix(ocean,lit,sea.sky.storm)
    material.colorNode=mix(squall,mix(original,gold.background,.86),sunset)
  }
  return {
    preview:model.hull,
    ready:Promise.all([model.ready,clouds?.ready,gold?.ready]).then(()=>{}),
    get time(){return motion.time},
    boat:()=>({x:0,z:root.position.z,vx:0,vz:speed}),
    placeCamera(camera,mode,orbit,k){
      const {y,z}=root.position
      const p=camera.position,t=motion.time
      rain?.update(t,mode==='deckside',sunset.value>0,motion.green)
      if(mode==='deckside'){
        const pass=Math.sin(.34*(t-5.6))
        p.set((12.25+1.12*Math.cos(t*.63))*k,0,z+14.5-7.35*pass)
        const swell=motion.ride(p.x,p.z)
        const ride=1.64+.84*swell,crest=elevation(p.x,p.z)+1.28
        p.y=.5*(ride+crest+Math.hypot(ride-crest,.65))
        const stem=new Vector3(.65,3.38,12.32+.49*pass).applyMatrix4(root.matrixWorld)
        const aim=stem.y*.82+.18*y
        stem.y=.5*(p.y+.45+aim+Math.hypot(p.y+.45-aim,1.24))
        camera.lookAt(stem)
        camera.rotateZ(.035*Math.sin(t*1.51))
        return
      }
      if(mode==='low'){
        p.set(1.67,5.74,-5.7).applyMatrix4(root.matrixWorld)
        camera.lookAt(new Vector3(.78,4.38,13).applyMatrix4(root.matrixWorld))
        camera.rotateZ(-root.rotation.z*.78)
        return
      }
      if(mode==='orbit'){
        p.copy(orbit.position).add(root.position)
        p.y=Math.max(p.y,elevation(p.x,p.z)+1.14)
        camera.lookAt(0,y+9,z)
        return
      }
      const aerial=mode==='aerial'
      let roll=0
      if(aerial){
        // Track across the wake on a banking arc. Hold altitude above
        // mean sea level so the hull can rise against the horizon.
        const yaw=.77+.59*Math.sin(.237*(t-5.45))
        const radius=k*(49.7+3.8*Math.cos(t*.267))
        p.set(-radius*Math.sin(yaw),39+.24*y+3.7*Math.sin(.28*t),z-radius*Math.cos(yaw))
        roll=.018*Math.cos(.237*(t-5.45))
      }else{
        const yaw=.907+.122*Math.sin(.43*t+.3)
        const range=k*(43.6+1.85*Math.sin(.64*t-.38))
        const dx=Math.sin(yaw),dz=Math.cos(yaw)
        p.set(range*dx,0,z+range*dz)
        const swell=motion.ride(p.x,p.z)
        const bank=motion.ride(p.x+2*dz,p.z-2*dx)-motion.ride(p.x-2*dz,p.z+2*dx)
        const ride=1.88+.66*swell+.31*Math.sqrt(swell*swell+1.1)
        const floor=elevation(p.x,p.z)+1.1
        p.y=.5*(ride+floor+Math.hypot(ride-floor,.38))
        roll=.058*Math.tanh(bank*.54)+.009*Math.sin(t*1.84)
      }
      const lead=aerial?-1.5:2.55+.69*Math.sin(.74*t)
      const range=Math.hypot(p.x,z+lead-p.z)
      const target=Math.atan2(y+(aerial?10.8:11.38)-p.y,range)
      // Keep some air over the pennant as the bow pitches. A smooth
      // angular limit avoids a snap when the operator takes up the tilt.
      const top=new Vector3(0,29.25,-1.78).applyMatrix4(root.matrixWorld)
      const depth=(-p.x*(top.x-p.x)+(z+lead-p.z)*(top.z-p.z))/range
      const limit=Math.atan2(top.y-p.y,depth)-camera.fov*Math.PI/360+.044
      const tilt=.5*(target+limit+Math.hypot(target-limit,.046))
      camera.lookAt(0,p.y+range*Math.tan(tilt),z+lead)
      camera.rotateZ(roll)
    },
    step(_renderer,dt,enabled){wake=enabled;motion.step(dt)},
    weather(renderer,style){
      sunset.value=style==='sunset'?1:0
      const direction=style==='day'?day:style==='sunset'?late:sun
      sea.sky.update(renderer,motion.time,{style,direction})
      clouds?.update(motion.time)
      gold?.update(motion.time)
    },
    update(renderer,_offset,spray,foam){
      sprayField.update(spray&&wake)
      wash.update(motion.impact,wake?foam:0)
      deck.update(motion.time,motion.green)
      rig.slam.value=model.slam.value=motion.impact
      rig.time.value=motion.time
      crew.pose(motion.time,motion.impact)
      model.time.value=motion.time
      sea.setVessel(0,root.position.z,0,root.position.y,29,8.6)
      sea.update(renderer,motion.time,{spray,foam})
      shadow?.draw(renderer,sea.sky.sun.value)
    },
    render(renderer,camera){
      sea.prepare(renderer,camera)
      renderer.render(scene,camera)
    },
    elevation,cameraFloor:(x,z)=>elevation(x,z)+2,
    readings:()=>'Choose On deck to ride the bow · Drag in Orbit to look around',
    splash(){},
    grid:[preset.size!,preset.size!],transmission:false,reflections:false,
    dispose(){rain?.dispose();shadow?.dispose();gold?.dispose();clouds?.dispose();deck.dispose();crew.dispose();rig.dispose();sprayField.dispose();wash.dispose();model.dispose();root.removeFromParent();sea.dispose()},
  }
}
