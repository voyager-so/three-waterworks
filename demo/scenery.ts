import {addRanges} from './ranges'
import {bakeShoaling} from '../src/shoaling'
import { createMooring } from './mooring'
import type { HelmPose } from '../src'
import type { Rain } from '../src/rain'
import { Color, Mesh, Vector3, MeshBasicMaterial,
  DoubleSide, type Scene } from 'three/webgpu'
import { createPlants, shadePlants } from './plants'
import { SUN, sampleWaves, type WaterStyle } from '../src/waves'
import { IslandBatch } from './assets-landmarks'
import { coast, coastFinish } from './assets-coast'
import { seabedGeometry, reefDepth } from './assets-seabed'
import { clearanceMap } from './assets-camera'
import { buoyGeometry, createLaunch } from './assets-launch'

/** Deterministic trajectory makes launch wake performance comparisons reproducible. */
export function route(t:number) {
  const phase=t*.72, c=Math.cos(phase), s=Math.sin(phase)
  const x=7.8*s, z=5.7*c+1.42*s-3.7
  return { x,z, vx:.72*7.8*c, vz:.72*(-5.7*s+1.42*c) }
}

export function createScenery(scene:Scene,style:WaterStyle,{seabed=style==='reef',rain,shoaling:refract=false,high=true,detailed=high}:{seabed?:boolean,rain?:Rain,shoaling?:boolean,high?:boolean,detailed?:boolean}={}) {
  const ranges=style==='storm'?null:addRanges(scene,style,false,detailed)
  const storm=style==='storm'
  const brush=storm?new IslandBatch(12000):undefined
  const { geometry, rocks, grove } = coast(style,brush)
  const sun=new Vector3(...SUN[style]).normalize()
  shadePlants(geometry,grove,sun)
  const plants=createPlants(scene,grove,style==='sunset'?{
    sun,key:new Color(1.03,.34,.18),fill:new Color(.19,.094,.14),haze:new Color(.68,.23,.18),density:.004,clear:26,
  }:{sun,density:.008,clear:24})
  const shoaling=style==='reef'&&refract?
    bakeShoaling(reefDepth(rocks)):undefined
  const ground=clearanceMap(geometry,.94,48,grove)
  const cliff=coastFinish(rain,style)
  const land=new Mesh(geometry,cliff.material)
  const bed=seabed ? new Mesh(seabedGeometry(),new MeshBasicMaterial({vertexColors:true,side:DoubleSide})) : null
  if(bed) {
    bed.renderOrder=-1
    scene.add(bed)
  }
  const launch=createLaunch(style,rain,high)
  const {boat,finish}=launch
  const buoy = buoyGeometry()
  const buoys = [[-7,4],[6,-10.5],[1,-13]].map(([x,z])=>{
    const marker = new Mesh(buoy,finish)
    marker.position.set(x,0,z)
    return marker
  })
  const moorings=buoys.map(m=>createMooring(m.position.x,m.position.z,style,shoaling?.sample))
  const objects = [boat,land,...buoys]
  const cover=brush?new Mesh(brush.build(),cliff.material):undefined
  if(cover)scene.add(cover)
  scene.add(...objects)

  function update(t:number,pilot?:HelmPose) {
    plants.update(t)
    cliff.time.value=t
    const state=pilot??route(t)
    const {x,z,vx,vz}=state
    const speed=Math.hypot(vx,vz)
    const heading=pilot?.heading??Math.atan2(vx,vz)
    const fx=Math.sin(heading),fz=Math.cos(heading)
    const h = (u:number,v:number) =>{
      const px=x+u*fx+v*fz,pz=z+u*fz-v*fx
      return shoaling?shoaling.sample(px,pz,t,style).height:sampleWaves(px,pz,t,style)
    }
    const bow=h(1.46,0), stern=h(-1.46,0)
    // The signed curvature of the route drives steering and turn-in bank.
    const ax=-.72*.72*x, az=-.72*.72*(z+3.7)
    const yawRate=pilot?.yawRate??(vz*ax-vx*az)/(speed*speed)
    const bank=.34*Math.atan(yawRate*speed/9.81)
    launch.update(t,speed,yawRate)
    const pitch = Math.atan2(bow-stern,2.92)
    const roll = Math.atan2(h(0,.65)-h(0,-.65),1.3)
    boat.position.set(x,.022+.00094*speed*speed+(bow+stern+h(0,0)*2)*.25,z)
    boat.rotation.set(-pitch-.0019*speed*speed,heading,roll*.69-bank,'YXZ')
    for(let i=0;i<buoys.length;i++){
      const {y,rx,rz}=moorings[i](t)
      buoys[i].position.y=y
      buoys[i].rotation.set(rx,0,rz)
    }
    return state
  }

  function cameraFloor(x:number,z:number,sightLine=false) {
    let y=Math.max(sightLine?.65:storm?1.6:.92,ground(x,z))
    const clearance=(px:number,py:number,pz:number,d:number) =>
      py-Math.max(0,Math.hypot(px-x,pz-z)-d)
    if(!sightLine)y=Math.max(y,clearance(boat.position.x,boat.position.y+2.3,boat.position.z,2.7))
    for (const {position:p} of buoys) y=Math.max(y,clearance(p.x,p.y+1.6,p.z,.45))
    return y
  }

  function dispose() {
    ranges?.()
    plants.dispose()
    scene.remove(...objects)
    shoaling?.dispose()
    launch.dispose()
    buoy.dispose()
    bed?.removeFromParent()
    bed?.geometry.dispose()
    bed?.material.dispose()
    cover?.removeFromParent()
    cover?.geometry.dispose()
    land.geometry.dispose()
    land.material.dispose()
  }
  const marks=buoys.map(({position:{x,z}})=>({x,z,radius:.42}))
  return {ready:plants.ready,update,dispose,rocks,marks,cameraFloor,shoaling,boat}
}
