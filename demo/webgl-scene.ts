import {
  BoxGeometry, BufferAttribute, Color, DirectionalLight, Group, HemisphereLight, Mesh, MeshStandardMaterial,
  PlaneGeometry, Scene, Vector3, type BufferGeometry,
} from 'three'
import {createOcean,oceanPreset,type WebGLOceanOptions,type WebGLTerrain} from '../src/webgl'
import type { StudyID } from './studies'

export const liveWebGLStudies=new Set<StudyID>(['coast','reef','storm','sunset','offshore'])

function coastalBed(){
  const size=193,span=100
  const geometry=new PlaneGeometry(span,span,size-1,size-1).rotateX(-Math.PI/2)
  const vertices=geometry.getAttribute('position')
  const heights=new Float32Array(vertices.count),colors=new Float32Array(vertices.count*3)
  const colour=new Color(),sand=new Color(0xc3aa7d),rock=new Color(0x928175),grass=new Color(0x656540)
  for(let i=0;i<vertices.count;i++){
    const x=vertices.getX(i),z=vertices.getZ(i)
    const peninsula=Math.hypot((x+16+2.6*Math.sin(z*.17))/17,(z+16)/11)
    const bluff=Math.hypot((x+25)/14,(z+25)/13)
    const islet=Math.hypot((x+10)/4.5,(z+31)/6)
    const rocks=Math.hypot((x+3.2)/2.9,(z+20.5)/1.6)
    const foot=Math.max(1-peninsula,1-bluff,1-islet,.32-rocks)
    const grain=Math.sin(x*.73+z*.54)*Math.sin(z*.94-x*.33)
    const high=Math.max(0,foot-.22)
    const ledge=Math.sin(8.4*x+Math.sin(3.5*z))*.42+Math.sin(z*2.4-x*1.6)*.58
    const h=foot*5.9-1.04+high*high*5.5
      +Math.min(1,high*3.8)*(grain*.8+ledge*.48)
    // Deep water meets the unbounded part of the surface with the same depth.
    const edge=Math.max(Math.abs(x),Math.abs(z))/(span/2)
    const blend=Math.min(1,Math.max(0,(edge-.79)/.2))
    const y=h*(1-blend)-12*blend
    heights[i]=y
    vertices.setY(i,y)
    colour.copy(sand).lerp(rock,Math.min(1,Math.max(0,y*.68)))
    colour.lerp(grass,Math.min(.82,Math.max(0,(y-2.1+grain*.7)*.48)))
    colour.multiplyScalar(.89+.15*grain+.08*ledge+.047*Math.sin(14*y+2*Math.sin(x*.75)))
    colour.toArray(colors,i*3)
  }
  geometry.setAttribute('color',new BufferAttribute(colors,3))
  geometry.computeVertexNormals()
  const terrain:WebGLTerrain={heights,width:size,height:size,bounds:[-span/2,-span/2,span/2,span/2]}
  return {geometry,terrain}
}

function launch(){
  const root=new Group(), geometries:BufferGeometry[]=[],materials:MeshStandardMaterial[]=[]
  function material(color:number,roughness=.73){
    const value=new MeshStandardMaterial({color,roughness})
    materials.push(value)
    return value
  }
  const hull=material(0x394c52),deck=material(0xa17b4f),cabin=material(0xe7dfc4),glass=material(0x233945,.26)
  const trim=material(0x918370)
  const metal=material(0x758587,.36)
  function block(w:number,h:number,d:number,x:number,y:number,z:number,look:MeshStandardMaterial){
    const geometry=new BoxGeometry(w,h,d)
    geometries.push(geometry)
    const part=new Mesh(geometry,look)
    part.position.set(x,y,z)
    root.add(part)
  }
  const geometry=new BoxGeometry(1.32,.60,3.68,2,1,8)
  const p=geometry.getAttribute('position')
  for(let i=0;i<p.count;i++){
    const z=p.getZ(i),y=p.getY(i)
    const beam=(z>=0?.88+.12*(1-z/1.84):1-.94*(-z/1.84)**2)*(y<0?.63:1)
    p.setX(i,p.getX(i)*beam)
    p.setY(i,y+(z<0?.13*(z/1.84)**2:0))
  }
  geometry.computeVertexNormals()
  geometries.push(geometry)
  root.add(new Mesh(geometry,hull))
  block(.99,.08,2.05,0,.30,.20,deck)
  block(.59,.06,.76,0,.36,-1.16,deck)
  block(.36,.25,.39,0,.45,1.16,trim)
  block(.83,.56,1.08,0,.63,.02,cabin)
  block(.91,.10,1.21,0,.94,.02,cabin)
  block(.82,.26,.026,0,.69,-.53,glass)
  for(const side of [-1,1]){
    block(.024,.23,.31,side*.418,.69,-.29,glass)
    block(.024,.23,.31,side*.418,.69,.11,glass)
    block(.035,.037,1.54,side*.46,.41,.44,metal)
    for(const z of [.55,1.13])block(.032,.15,.03,side*.46,.34,z,metal)
  }
  block(.038,.54,.038,0,1.23,.25,metal)
  block(.30,.039,.043,0,1.27,.25,metal)
  block(.12,.064,.09,0,1.50,.25,cabin)
  return {root,dispose(){for(const g of geometries)g.dispose();for(const m of materials)m.dispose()}}
}

export function createWebGLStudy(id:StudyID,params:URLSearchParams){
  const scene=new Scene()
  const coastal=id==='coast'||id==='reef'
  const look=id==='sunset'?'sunset':id==='storm'?'storm':coastal?'tropical':
    params.get('sky')==='sunset'?'sunset':params.get('sky')==='day'?'tropical':'atlantic'
  const options:WebGLOceanOptions=oceanPreset(look,'high')
  const shore=coastal?coastalBed():undefined
  const ground=shore&&new Mesh(shore.geometry,new MeshStandardMaterial({vertexColors:true,roughness:1}))
  if(ground&&shore){
    scene.add(ground)
    options.terrain=shore.terrain
    options.bedDepth=12
  }
  const ocean=createOcean(scene,options)
  const sun=new DirectionalLight(look==='sunset'?0xffbd84:0xffeddb,look==='storm'?.62:2.05)
  sun.position.set(-6,look==='sunset'?2:8,-7)
  const fill=new DirectionalLight(0xe6e4d4,coastal?.92:.52)
  fill.position.set(4,5,9)
  scene.add(sun,fill,new HemisphereLight(0xc4d9e5,0x84776a,look==='storm'?1.6:1.40))

  const boat=launch()
  scene.add(boat.root)
  const vertical=new Vector3(),forward=new Vector3()
  const bearing=new Vector3(.32,0,-1).normalize()
  function update(time:number,foam:number){
    ocean.update(time,{foam})
    const x=(coastal?1:3)+1.6*Math.sin(time*.27),z=(coastal?-4:-4)+.9*Math.cos(time*.23)
    const height=ocean.elevation(x,z)-.04
    const pitch=(ocean.elevation(x+bearing.x*1.5,z+bearing.z*1.5)
      -ocean.elevation(x-bearing.x*1.5,z-bearing.z*1.5))/3
    const roll=(ocean.elevation(x+bearing.z*.52,z-bearing.x*.52)
      -ocean.elevation(x-bearing.z*.52,z+bearing.x*.52))/1.04
    vertical.set(-bearing.x*pitch-bearing.z*roll,1,-bearing.z*pitch+bearing.x*roll).normalize()
    forward.copy(bearing).projectOnPlane(vertical).normalize()
    boat.root.position.set(x,height,z)
    boat.root.up.copy(vertical)
    boat.root.lookAt(x+forward.x,height+forward.y,z+forward.z)
    // The bow is modelled along local -Z.
    boat.root.rotateY(Math.PI)
  }
  return {scene,coastal,update,dispose(){
    ocean.dispose()
    boat.dispose()
    ground?.geometry.dispose()
    ground?.material.dispose()
  }}
}
