import {panorama} from './panorama'
import { BufferGeometry, Float32BufferAttribute, Color, FrontSide, DoubleSide, InstancedBufferAttribute, InstancedMesh, Mesh, MeshBasicNodeMaterial, Object3D, Vector3, type Node, type Scene } from 'three/webgpu'
import { attribute, cameraPosition, positionGeometry, positionWorld, uniform, wgsl, wgslFn } from 'three/tsl'
import { createBluewater, createFloat, createHullContact, createHydrostatics, createInteractionField, createSpectralProbe,
  type BoatState, type BuoyancyWater } from '../src'
import { barrel, container, crate, lashedCrate, plank, ring, rope, skiff } from './cargo-assets'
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
  let dome=mix(vec3f(.18,.18,.19),vec3f(.58,.63,.72),.5+.5*n.y);
  let sunlit=key*(.38*max(0.,dot(n,sun)));
  let fresnel=pow(1.-saturate(dot(n,view)),3.);
  let sheen=pow(saturate(dot(reflect(-view,n),sun)),select(32.,52.,metal));
  let shine=select(.075,.22,metal)+select(0.,.10,rubber);
  var pigment=tint*tone;
  if(tag>4.5){
    let twist=sin(531.*(q.x+q.y+q.z)+1.71*sin(97.*(q.x-q.z)));
    pigment*=.47+.16*twist+.31*corrosion(q.xz*203.);
  }
  if(metal){
    let st=vec2f(q.x+.83*q.z,q.y-.32*q.x);
    let pits=corrosion(st*104.);
    let stain=corrosion(st*vec2f(15.,2.4))*.64+corrosion(st*5.)*.36;
    let scuff=corrosion(st*vec2f(6.,88.));
    let rim=smoothstep(.86,1.,abs(q.y));
    let leach=corrosion(vec2f(34.*st.x,1.36*q.y)+stain*.47);
    let streak=leach*smoothstep(.25,.99,q.y+stain*.42);
    let rust=smoothstep(.61,.83,stain+.18*(pits-.5)+.095*rim+.12*streak);
    pigment=mix(pigment*(.56+.58*stain+.19*pits),vec3f(.163,.056,.019)*(.19+1.13*pits),rust);
    pigment+=vec3f(.18,.15,.12)*smoothstep(.93,1.18,scuff+.23*pits);
  }
  let color=pigment*(dome+sunlit)+vec3f(.45,.57,.60)*(sheen*shine+fresnel*.047);
  let haze=1.-exp(-.0038*max(0.,distance(p,eye)-4.));
  return mix(color,vec3f(.31,.38,.42),haze);
}`,[noise])

function manifest(){
  const woods=[crate(2.1,2),lashedCrate(2.53),crate(1.8,0)]
  const casks=Array.from({length:4},(_,i)=>barrel(1.18+i*.131,i))
  const floats=Array.from({length:3},(_,i)=>ring(.99+i*.10,i))
  const boards=Array.from({length:4},(_,i)=>plank(.24+i*.052,.085+i*.014,1.27+i*.27,i))
  const line=rope(),box=container()
  const assets=[...woods,...casks,...floats,...boards,line,box]
  const placements=[
    {asset:woods[1],x:-.96,z:4.2,roll:.12,yaw:-.41},
    {asset:casks[3],x:1.44,z:3.5,roll:1.39,yaw:.67},
    {asset:floats[2],x:.73,z:4.99,roll:.05,yaw:.49},
    {asset:boards[2],x:-2.98,z:3.1,roll:.03,yaw:.74},
    {asset:line,x:-2.67,z:4.65,roll:.06,yaw:-.51},
    {asset:box,x:3.72,z:-2.39,roll:.36,yaw:-1.08},
    {asset:casks[0],x:-3.48,z:.48,roll:.46,yaw:1.23},
    {asset:woods[0],x:.91,z:-.81,roll:.31,yaw:.53},
    {asset:casks[2],x:-6.14,z:-5.48,roll:.17,yaw:-.92},
    {asset:boards[3],x:-4.1,z:-8.6,roll:.02,yaw:1.91},
    {asset:floats[0],x:-8.1,z:-10.71,roll:.09,yaw:.22},
    {asset:woods[2],x:2.94,z:-14.01,roll:.32,yaw:-.31},
    {asset:casks[1],x:4.4,z:-14.94,roll:1.44,yaw:.62},
    {asset:boards[1],x:9.64,z:-9.12,roll:-.09,yaw:-.78},
    {asset:casks[2],x:-2.16,z:-21.05,roll:1.35,yaw:.24},
  ]
  return {assets,placements}
}

const waterTime=3.2,current={x:.065,z:.018},bearing=1.14
const tick=1/120
export function createCargo(scene:Scene,reflections:boolean,high:boolean,contactEnabled:boolean,transmission:boolean):Runtime{
  const pool=createInteractionField({size:257,style:'storm',swellScale:0})
  pool.setHullScale(.68)
  const depth=new URLSearchParams(location.search).get('cargo')==='shoal'?3.2:undefined
  const sun=new Vector3(-.46,.17,-.94)
  const sky=panorama('evening',sun,[.91,.75,.57],high)
  const sea=createBluewater(scene,{depth,interaction:pool,sky:'sunset',windSpeed:depth?11.3:9.1,fetch:depth?7700:56000,direction:bearing,
    size:high?256:128,meshDensity:high?8:4,ripples:false,waveShadows:false,reflections,
    choppiness:depth?1.62:1.22,lighting:{environment:sky?.environment,sun:{direction:sun,color:new Color(1.18,.67,.33),intensity:.94},
      deepColor:depth?new Color(.041,.058,.042):new Color(.029,.059,.056),scattering:new Color(.149,.195,.171),foam:.73,roughness:.037}})
  sky?.install(sea.sky.mesh.material)
  // The camera stays above the waves. The first intersection of
  // the continuous sea is front-facing, including beside the hull.
  sea.mesh.material.side=FrontSide
  const probe=createSpectralProbe(sea.waves.bands.map(b=>b.spectrum),{maxModes:high?1024:384})
  const through=contactEnabled&&transmission?cargoOptics(sea,reflections,depth):undefined
  const contact=contactEnabled?createHullContact({capacity:128}):undefined
  contact?.apply(sea.mesh.material,{sun:sea.sky.sun})
  const paint=new MeshBasicNodeMaterial({side:DoubleSide})
  const key=uniform(new Color(1.32,.91,.53))
  const color=shade(positionWorld,positionGeometry,cameraPosition,attribute('color','vec3'),
    attribute('cargoFinish','float'),sea.sky.sun,key) as Node<'vec3'>
  paint.colorNode=contact?.paint(color,attribute('contactSlot','float').round())??color
  const {assets,placements}=manifest()
  const volumes=new Map(assets.map(asset=>[asset,createHydrostatics(asset.proxy).localVolume]))
  let time=0,physics=-.26,carry=0
  const wave=(x:number,z:number,t=physics,modeLimit=128)=>probe.sample(x,z,t+waterTime,{modeLimit})
  const elevation=(x:number,z:number)=>wave(x,z,time,256).height
  const clock=uniform(0)
  const drips=contactEnabled?createSpray(clock,{capacity:1024,elevation,style:'storm',drainage:true}):undefined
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
  const door=bodies.find(b=>b.asset===assets.at(-1))!
  const spill=high&&drips?doorFlow(scene,door.root):undefined
  const focus=new Vector3(-.96,0,4.2)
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
    boat.position.set(pose.x,sample.height-.057,pose.z)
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
    spill?.step(physics,door.body.velocity,door.body.angularVelocity,door.plane.h)
    focus.lerp(bodies[0].root.position,1-Math.exp(-tick*1.65))
    focus.y=0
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
    ready:Promise.all([models.ready,sky?.ready]).then(()=>{}),focus:()=>focus,get time(){return time},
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
      sky?.update(time)
      spill?.draw(spray)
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
      spill?.dispose()
      boat.removeFromParent()
      launch.geometry.dispose()
      for(const {mesh} of batches){mesh.removeFromParent();mesh.dispose()}
      for(const {geometry} of assets)geometry?.dispose()
      models.dispose()
      drips?.dispose()
      paint.dispose()
      through?.dispose()
      contact?.dispose()
      sky?.dispose()
      sea.dispose()
      pool.dispose()
    },
  }
}

// A sprung door gasket releases narrow ribbons. Keep the launch pose
// of each cross section so the falling water never rotates with the box.
function doorFlow(scene:Scene,root:Object3D){
  const count=88,streams=9
  const geometry=new BufferGeometry()
  const coords=new Float32BufferAttribute(new Float32Array(count*streams*6),3)
  const index:number[]=[],alpha:number[]=[]
  const history=Array.from({length:streams},(_,j)=>Array.from({length:count},(_,k)=>{
    const i=2*(j*count+k)
    if(k)index.push(i-2,i-1,i,i,i-1,i+1)
    const a=.21+.16*Math.sin(3.7*j)
    alpha.push(a,a)
    return {p:new Vector3(),v:new Vector3(),width:new Vector3()}
  }))
  geometry.setIndex(index)
  geometry.setAttribute('position',coords)
  geometry.setAttribute('density',new Float32BufferAttribute(alpha,1))
  const material=new MeshBasicNodeMaterial({color:0xd3e8f3,transparent:true,side:DoubleSide,depthWrite:false})
  material.opacityNode=attribute('density','float')
  const mesh=new Mesh(geometry,material)
  mesh.frustumCulled=false
  mesh.name='Door runoff'
  scene.add(mesh)
  let cursor=0,n=0
  const out=new Vector3(),q=new Vector3()
  return {
    step(t:number,velocity:Vector3,spin:Vector3,h:number){
      cursor=(cursor+count-1)%count
      n=Math.min(count,n+1)
      out.set(0,0,1).applyQuaternion(root.quaternion)
      const surge=.63+.22*Math.sin(t*3.7)+.15*Math.cos(t*11.)
      for(let j=0;j<streams;j++){
        const {p,v,width}=history[j][cursor]
        const pulse=.5+.5*Math.sin(t*31+j*11+Math.sin(84*t+j))
        p.set(.038+.02*(j-4)*surge,.55+.007*pulse,2.49).applyQuaternion(root.quaternion)
        v.crossVectors(spin,p).add(velocity).addScaledVector(out,.43+.68*surge+.18*pulse)
        v.y-=.35+.18*pulse
        p.add(root.position)
        const r=.027*surge*(.24+1.14*pulse)*Math.max(0,Math.min(1,(p.y-h)*4))
        width.set(r,0,.36*r).applyQuaternion(root.quaternion)
      }
    },
    draw(enabled:boolean){
      mesh.visible=enabled
      if(!enabled)return
      for(let j=0;j<streams;j++)for(let k=0;k<count;k++){
        const age=k*tick
        const {p,v,width}=history[j][(cursor+Math.min(k,n-1))%count]
        q.copy(p).addScaledVector(v,age)
        q.y-=4.905*age*age
        const w=k<n?1/(1+age*1.65):0,i=2*(j*count+k)
        q.addScaledVector(width,w)
        coords.setXYZ(i,q.x,q.y,q.z)
        q.addScaledVector(width,-2*w)
        coords.setXYZ(i+1,q.x,q.y,q.z)
      }
      coords.needsUpdate=true
    },
    dispose(){mesh.removeFromParent();geometry.dispose();material.dispose()},
  }
}
