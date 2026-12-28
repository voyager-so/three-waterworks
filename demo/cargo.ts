import { Color, FrontSide, DoubleSide, InstancedBufferAttribute, InstancedMesh, Mesh, MeshBasicNodeMaterial, Object3D, Vector3, type Node, type Scene } from 'three/webgpu'
import { attribute, cameraPosition, positionGeometry, positionWorld, uniform, wgsl, wgslFn } from 'three/tsl'
import { createBluewater, createFloat, createHullContact, createHydrostatics, createInteractionField, createSpectralProbe,
  type BoatState, type BuoyancyWater } from '../src'
import { barrel, container, crate, plank, ring, rope, skiff } from './cargo-assets'
import { cargoModels } from './cargo-models'
import { cargoOptics } from './cargo-optics'
import { cargoCollider, cargoCollisions } from './cargo-motion'
import { createSpray } from '../src/spray'
import type { Runtime } from './runtime'

const noise=wgsl(`fn corrosion(uv:vec2f)->f32{
  let f=fract(uv);
  let w=f*f*(3.-2.*f);
  let i=dot(floor(uv),vec2f(17.1,73.3));
  let h=fract(sin(i+vec4f(0.,17.1,73.3,90.4))*43758.5);
  return mix(mix(h.x,h.y,w.x),mix(h.z,h.w,w.x),w.y);
}`)

const shade=wgslFn(`fn cargoPaint(p:vec3f,q:vec3f,eye:vec3f,tint:vec3f,tag:f32,sun:vec3f,key:vec3f)->vec3f{
  let view=normalize(eye-p);
  let crossN=cross(dpdx(p),dpdy(p));
  let n=normalize(crossN)*sign(dot(crossN,view));
  let along=select(q.x,q.z,tag>.5);
  let cut=select(.91*q.y+.41*q.z,.91*q.y+.41*q.x,tag>.5)+select(0.,-q.y*.87,tag>1.5);
  let grain=sin(340.*cut+1.8*sin(12.*along+34.*cut)+sin(94.*cut));
  let board=.94+.10*sin(48.*cut+1.3*sin(along*11.))+grain*.067*(1.-smoothstep(.004,.036,fwidth(cut)));
  let weather=.9+.075*sin(122.*q.z+98.*q.x+31.*q.y)*sin(144.*q.y-81.*q.x);
  let metal=tag>2.5&&tag<3.5;
  let rubber=tag>3.5;
  let tone=select(board,weather,tag>2.5);
  let dome=mix(vec3f(.47,.47,.40),vec3f(.82,.87,.91),.5+.5*n.y);
  let sunlit=key*(.38*max(0.,dot(n,sun)));
  let fresnel=pow(1.-saturate(dot(n,view)),3.);
  let sheen=pow(saturate(dot(reflect(-view,n),sun)),select(32.,52.,metal));
  let shine=select(.075,.22,metal)+select(0.,.10,rubber);
  var pigment=tint*tone;
  if(metal){
    let st=vec2f(q.x+.83*q.z,q.y-.32*q.x);
    let pits=corrosion(st*104.);
    let stain=corrosion(st*vec2f(15.,2.4))*.64+corrosion(st*5.)*.36;
    let scuff=corrosion(st*vec2f(6.,88.));
    let rim=smoothstep(.86,1.,abs(q.y));
    let rust=smoothstep(.59,.79,stain+.13*(pits-.5)+.13*rim);
    pigment=mix(pigment*(.56+.58*stain+.19*pits),vec3f(.14,.048,.016)*(.42+pits),rust);
    pigment+=vec3f(.18,.15,.12)*smoothstep(.93,1.18,scuff+.23*pits);
  }
  let color=pigment*(dome+sunlit)+vec3f(.45,.57,.60)*(sheen*shine+fresnel*.047);
  let haze=1.-exp(-.0038*max(0.,distance(p,eye)-4.));
  return mix(color,vec3f(.31,.38,.42),haze);
}`,[noise])

function manifest(){
  let state=21913
  const random=()=> (state=Math.imul(state,1664525)+1013904223>>>0)/4294967296
  const woods=Array.from({length:6},(_,i)=>crate(1.24+i*.13,i))
  const casks=Array.from({length:7},(_,i)=>barrel(.87+i*.075,i))
  const floats=Array.from({length:3},(_,i)=>ring(.99+i*.10,i))
  const boards=Array.from({length:4},(_,i)=>plank(.24+i*.052,.085+i*.014,1.27+i*.27,i))
  const line=rope(),box=container()
  const assets=[...woods,...casks,...floats,...boards,line,box]
  const placements=[
    {asset:casks[5],x:2.10,z:5.02,roll:1.39,yaw:.48},
    {asset:floats[2],x:-4.65,z:4.92,roll:.05,yaw:.42},
    {asset:woods[4],x:-1.82,z:4.43,roll:.06,yaw:-.33},
    {asset:floats[1],x:-.55,z:3.69,roll:.05,yaw:2.52},
    {asset:woods[3],x:2.77,z:2.81,roll:-.21,yaw:1.02},
    {asset:casks[6],x:4.31,z:.95,roll:1.42,yaw:.46},
    {asset:floats[2],x:2.81,z:-1.22,roll:.02,yaw:.42},
    {asset:line,x:-5.49,z:1.35,roll:.08,yaw:-.51},
    {asset:casks[3],x:-2.74,z:2.71,roll:1.28,yaw:-1.14},
    {asset:boards[3],x:-5.27,z:-2.56,roll:.12,yaw:.7},
    {asset:woods[1],x:-2.94,z:-.81,roll:.44,yaw:-.71},
    {asset:box,x:6.42,z:-5.62,roll:.29,yaw:-.63},
  ]
  for(let j=0;j<10;j++){
    const width=7+2*j
    const count=5+Math.floor(j*.85)
    for(let i=0;i<count;i++){
      const x=width*(2*(i+.02+random()*.96)/count-1)
      const z=-2-j*4.08+4.18*random()
      if(placements.some(p=>Math.hypot(p.x-x,p.z-z)<(p.asset===box?3.2:1.28)))continue
      const pick=random()
      const kind=pick<.40?woods:pick<.75?casks:pick<.90?floats:boards
      const asset=kind[Math.floor(random()*kind.length)]
      const roll=kind===casks?(random()>.42?1.57:.10)+.20*(random()-.5):.38*(random()-.5)
      placements.push({asset,x,z,roll,yaw:6.28*random()})
    }
  }
  return {assets,placements}
}

const waterTime=3.2,current={x:.065,z:.018},bearing=1.14
const tick=1/120
export function createCargo(scene:Scene,reflections:boolean,high:boolean,contactEnabled:boolean,transmission:boolean):Runtime{
  const pool=createInteractionField({size:257,style:'storm',swellScale:0})
  pool.setHullScale(.68)
  const depth=new URLSearchParams(location.search).get('cargo')==='deep'?undefined:3.2
  const sea=createBluewater(scene,{depth,interaction:pool,sky:'day',windSpeed:depth?12.5:9.1,fetch:depth?7700:56000,direction:bearing,
    size:high?256:128,meshDensity:high?8:4,ripples:false,waveShadows:false,reflections,
    choppiness:depth?1.62:1.22,lighting:{sun:{direction:new Vector3(-.42,.85,-.64),color:new Color(1.,.962,.89),intensity:.74},
      deepColor:depth?new Color(.041,.058,.042):new Color(.029,.059,.056),scattering:new Color(.149,.195,.171),foam:.73,roughness:.037}})
  // The camera stays above the waves. The first intersection of
  // the continuous sea is front-facing, including beside the hull.
  sea.mesh.material.side=FrontSide
  const probe=createSpectralProbe(sea.waves.bands.map(b=>b.spectrum),{maxModes:high?1024:384})
  const through=contactEnabled&&transmission?cargoOptics(sea,reflections,depth):undefined
  const contact=contactEnabled?createHullContact({capacity:128}):undefined
  contact?.apply(sea.mesh.material,{sun:sea.sky.sun})
  const paint=new MeshBasicNodeMaterial({side:DoubleSide})
  const key=uniform(new Color(.82,.81,.78))
  const color=shade(positionWorld,positionGeometry,cameraPosition,attribute('color','vec3'),
    attribute('cargoFinish','float'),sea.sky.sun,key) as Node<'vec3'>
  paint.colorNode=contact?.paint(color,attribute('contactSlot','float').round())??color
  const {assets,placements}=manifest()
  const volumes=new Map(assets.map(asset=>[asset,createHydrostatics(asset.proxy).localVolume]))
  let time=0,physics=-.26,carry=0
  const wave=(x:number,z:number,t=physics,modeLimit=128)=>probe.sample(x,z,t+waterTime,{modeLimit})
  const elevation=(x:number,z:number)=>wave(x,z,time,256).height
  const clock=uniform(0)
  const drips=contactEnabled?createSpray(clock,{capacity:512,elevation,style:'storm',drainage:true}):undefined
  if(drips)scene.add(drips.mesh)
  const bodies=placements.map(({asset,x,z,roll,yaw})=>{
    const root=new Object3D()
    root.name='Spilled cargo'
    root.rotation.set(0,yaw,roll,'YXZ')
    if(asset.model?.kind==='barrel')root.rotateY(2.7*x+z)
    root.position.set(x,wave(x,z).height+asset.half.y*(1-2*asset.density/1025),z)
    const mass=volumes.get(asset)!*asset.density
    const floated=createFloat(root,{hull:asset.proxy,mass,density:1025,dragCoefficient:.67,
      hullDamping:{linear:.13,angular:1.35}})
    const line=contact?.add(root,asset.shape,{width:.026})
    floated.velocity.set(current.x,0,current.z)
    return {asset,root,body:floated,line,collider:cargoCollider(root,asset.half,floated,asset.shape),modes:high&&z>0?1024:asset===assets.at(-1)?256:128,
      plane:{x,z,h:0,dx:0,dz:0}}
  })
  // Physics keeps an independent transform per body. Draw all copies of
  // one asset together in both the main view and the planar reflection.
  const batches=assets.flatMap(({geometry,proxy})=>{
    proxy.dispose()
    if(!geometry)return []
    const copies=bodies.filter(b=>b.asset.geometry===geometry)
    if(!copies.length)return []
    const slots=Float32Array.from(copies,b=>b.line?.id??-1)
    geometry.setAttribute('contactSlot',new InstancedBufferAttribute(slots,1))
    const mesh=new InstancedMesh(geometry,paint,copies.length)
    mesh.name='Spilled cargo'
    mesh.frustumCulled=false
    scene.add(mesh)
    return [{mesh,copies}]
  })
  const models=cargoModels(scene,bodies,sea.sky.sun,contact)
  const launch=skiff(),boat=new Mesh(launch.geometry,paint)
  boat.name='Open salvage skiff'
  scene.add(boat)
  const boatline=contact?.add(boat,launch.shape)
  launch.geometry.setAttribute('contactSlot',new InstancedBufferAttribute(new Float32Array([boatline?.id??-1]),1))
  // Keep the skiff dry independently of the optional optical layer.
  const cavity=createFloat(boat,{mask:[[-.47,-1.44],[.47,-1.44],[.57,-1.10],[.60,-.51],
    [.57,.15],[.45,.77],[.26,1.21],[0,1.54],[-.26,1.21],[-.45,.77],[-.57,.15],[-.60,-.51],[-.57,-1.10]]})
  sea.mesh.material.maskNode=cavity.mask!(positionWorld)
  function contactHeight(x:number,z:number,id:number){
    const plane=bodies[id]?.plane
    return plane?plane.h+plane.dx*(x-plane.x)+plane.dz*(z-plane.z):elevation(x,z)
  }
  const skiffBody=cargoCollider(boat,new Vector3(.66,.64,1.59))
  const colliders=[skiffBody,...bodies.map(b=>b.collider)],resolve=cargoCollisions()
  const pose:BoatState={x:-2,z:-10,vx:0,vz:0}
  function launchPose(t:number){
    pose.x=-3.62+1.82*t
    pose.z=-8.4+.67*t+.73*Math.sin(t*.61)
    pose.vx=1.82
    pose.vz=.67+.4453*Math.cos(t*.61)
    const sample=wave(pose.x,pose.z,t,256)
    const heading=Math.atan2(pose.vx,pose.vz)
    const bank=.095*Math.sin(t*.83)-.064
    const {normal}=sample
    boat.position.set(pose.x,sample.height+.044,pose.z)
    boat.rotation.set(Math.atan((normal.x*Math.sin(heading)+normal.z*Math.cos(heading))/normal.y)-.03,
      heading,Math.atan((normal.z*Math.sin(heading)-normal.x*Math.cos(heading))/normal.y)+bank,'YXZ')
    skiffBody.velocity.set(pose.vx,sample.velocity.y,pose.vz)
    boatline?.motion(skiffBody.velocity)
    cavity.sync()
  }
  const fluid:BuoyancyWater={height:0,velocity:new Vector3()}
  function integrate(hit?:(x:number,z:number,speed:number)=>void){
    launchPose(physics)
    for(const {root,body,line,modes,plane} of bodies){
      const {x,z}=root.position
      const surface=wave(x,z,physics,modes)
      const {normal,velocity}=surface
      plane.x=x;plane.z=z;plane.h=surface.height
      plane.dx=-normal.x/Math.max(.40,normal.y)
      plane.dz=-normal.z/Math.max(.40,normal.y)
      const vx=velocity.x+current.x,vz=velocity.z+current.z
      fluid.velocity!.x=vx
      fluid.velocity!.y=velocity.y
      fluid.velocity!.z=vz
      body.velocity.x+=tick*(.051-(body.velocity.x-vx)*.022)
      body.velocity.z+=tick*(.088-(body.velocity.z-vz)*.022)
      body.step(tick,(u,w)=>{
        fluid.height=surface.height+plane.dx*(u-x)+plane.dz*(w-z)
        return fluid
      })
      if(line){
        line.motion({x:body.velocity.x-vx,y:body.velocity.y-velocity.y,z:body.velocity.z-vz})
        if(hit)line.disturb(pool,tick,surface.height)
      }
    }
    resolve(colliders,hit)
    physics+=tick
  }
  for(let i=0;i<31;i++)integrate()
  launchPose(time)
  let foam=1,impacts=0
  function hit(x:number,z:number,speed:number){
    if(impacts>=3)return
    impacts++
    pool.splash(x,z,Math.min(.43,.07*speed))
  }
  return {
    get time(){return time},
    boat:()=>pose,
    step(renderer,dt,wake){
      dt=Math.min(.05,dt)
      time+=dt
      carry+=dt
      impacts=0
      while(carry>=tick-1e-9){
        integrate(wake?hit:undefined)
        carry-=tick
      }
      pool.step(renderer,dt,{boat:wake?pose:null})
      clock.value=time
      drips?.step(renderer,dt)
    },
    prepare(renderer,_camera,spray){
      sea.update(renderer,time+waterTime,{spray,foam})
      contact?.update(time,contactHeight,spray?drips?.drip:undefined)
      for(const {mesh,copies} of batches){
        for(let i=0;i<copies.length;i++){
          const {root}=copies[i]
          root.updateMatrix()
          mesh.setMatrixAt(i,root.matrix)
        }
        mesh.instanceMatrix.needsUpdate=true
      }
      if(drips){drips.mesh.visible=spray;drips.flush()}
    },
    render(renderer,camera){
      models.update(camera.position)
      sea.prepare(renderer,camera)
      renderer.render(scene,camera)
    },
    update(_renderer,_offset,_spray,amount){foam=amount},
    elevation,cameraFloor:(x,z)=>Math.max(.74,elevation(x,z)+.34),
    splash(x,z,strength){pool.splash(x,z,strength)},
    grid:pool.size,transmission:!!through,reflections,
    dispose(){
      boat.removeFromParent()
      launch.geometry.dispose()
      for(const {mesh} of batches){mesh.removeFromParent();mesh.dispose()}
      for(const {geometry} of assets)geometry?.dispose()
      models.dispose()
      drips?.dispose()
      paint.dispose()
      through?.dispose()
      contact?.dispose()
      sea.dispose()
      pool.dispose()
    },
  }
}
