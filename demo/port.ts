import {addRanges} from './ranges'
import { Color, Mesh, MeshBasicNodeMaterial, Vector3, type Node, type Scene } from 'three/webgpu'
import { bakeWaterline, createOcean, type WaterLamp } from '../src'
import {fullResolution} from './dive-quality'
import {nightLights} from './night-light'
import {harborLight,moonlitPaint,pierVisibility} from './port-light'
import {createPortAssets} from './port-assets'
import {createTrawler} from './trawler'
import {portRoute} from './port-route'
import type {Runtime} from './runtime'

export function createPort(scene:Scene,reflections:boolean,high=true):Runtime{
  const port=createPortAssets(scene)
  const ranges=addRanges(scene,'port',false,high)
  const trawler=createTrawler(scene)
  const paints=new Set<MeshBasicNodeMaterial>()
  trawler.root.traverse(obj=>{
    if(obj instanceof Mesh&&obj.material instanceof MeshBasicNodeMaterial&&obj.material.colorNode)
      paints.add(obj.material)
  })
  for(const paint of paints)paint.colorNode=moonlitPaint(paint.colorNode!) as Node<'vec3'>
  const deck=[new Vector3(),new Vector3()]
  const lamps:WaterLamp[]=[
    ...port.lights.map(position=>({position,intensity:new Color(34,12,2.8)})),
    ...port.beacons.map(position=>({position,intensity:new Color(11,.82,.21)})),
    ...deck.map(position=>({position,intensity:new Color(13,5.7,1.4)})),
  ]
  const paths=fullResolution(reflections)?nightLights(lamps,trawler.root,new Vector3(1.02,.81,3),pierVisibility(port.decks)):null
  const size=385
  const waterline=bakeWaterline(port.colliders,size)
  const light=harborLight(high)
  const ocean=createOcean(scene,{style:'sunset',lighting:light.lighting,swellScale:.16,
    size,waterline,reflections,lamps:paths?.lamps??lamps})
  ocean.sky.material.colorNode=light.sky
  const surface=ocean.mesh.material
  surface.colorNode=(surface.colorNode as Node<'vec3'>).add(light.glitter)
  ocean.simulation.setHullScale(1.24)
  let offset=0
  const route=(dt=0)=>portRoute(ocean.time+offset+dt)
  function renderPose(){
    light.dome?.update(ocean.time)
    light.t.value=ocean.time
    const {x,z,vx,vz}=route()
    const angle=Math.atan2(vx,vz)
    const u=Math.sin(angle),v=Math.cos(angle)
    const h=(a:number,b:number)=>ocean.elevation(x+u*a+v*b,z+v*a-u*b)
    const fore=h(2.2,0),aft=h(-2.2,0),left=h(0,.9),right=h(0,-.9)
    const y=.25*(fore+aft+left+right)
    const root=trawler.root
    root.position.set(x,y,z)
    root.rotation.set(Math.atan2(aft-fore,4.4),angle,Math.atan2(left-right,1.8),'YXZ')
    root.updateMatrixWorld(true)
    for(let i=0;i<2;i++)deck[i].set(i?.48:-.48,2.136,-.161).applyMatrix4(root.matrixWorld)
    trawler.update(ocean.time)
    ocean.hulls[0].value.set(x,z,vx,vz)
  }
  renderPose()
  return {
    ready:light.dome?.ready,ocean,boat:route,get time(){return ocean.time},
    step(renderer,dt,wake){
      ocean.step(renderer,dt,{boat:wake?route(Math.min(dt,.05)):null})
    },
    update(renderer,phaseOffset,spray,foam){
      offset=phaseOffset
      renderPose()
      paths?.update(renderer,ocean.time)
      ocean.update(renderer,ocean.time,{spray,foam})
    },
    cameraFloor(x,z){
      const {position:p}=trawler.root
      const range=Math.hypot(x-p.x,z-p.z)
      return Math.max(port.cameraFloor(x,z),4.25*Math.max(0,Math.min(1,4.6-range)))
    },
    elevation:ocean.elevation,
    splash(x,z,strength){
      const i=Math.round((x+32)*6),j=Math.round((z+32)*6)
      if(i>=0&&i<size&&j>=0&&j<size&&waterline[j*size+i]>=0)ocean.splash(x,z,strength)
    },
    grid:size,transmission:false,reflections,
    dispose(){light.dome?.dispose();ranges();paths?.dispose();ocean.dispose();trawler.dispose();port.dispose()},
  }
}
