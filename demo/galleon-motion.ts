import {BufferGeometry, Float32BufferAttribute, Group, Matrix4, Vector3} from 'three/webgpu'
import {createFloat, createSpectralProbe, type createBluewater} from '../src'

// Lines taken off the hull in metres. Each station gives Z, then half
// breadths at the floor, turn of the bilge, load line and bulwark.
const lines=[
  [-15.5,.11,.25,1.25,2.6],[-12,.23,1.1,2.72,3.2],[-8,1.1,2.87,3.74,3.64],
  [-3,2.05,3.63,4.23,3.91],[3,2.27,3.93,4.49,4.06],[7,1.62,3.56,4.32,3.97],
  [10,.68,2.65,3.82,3.65],[12,.24,1.28,3.04,3.32],[14,.09,.16,.62,1.94],
]
export const draftLine=1.05
export function displacementHull(){
  const position:number[]=[],indices:number[]=[]
  const levels=[-1.69,-.85,1.05,4.12]
  for(const [z,...width] of lines){
    for(const side of [1,-1])for(let i=0;i<4;i++){
      const j=side>0?i:3-i
      position.push(side*width[j],levels[j]-draftLine,z)
    }
  }
  const last=position.length/3-8
  for(let s=0;s<last;s+=8)for(let j=0;j<8;j++){
    const a=s+j,b=s+(j+1)%8
    if(j<4)indices.push(a,b,b+8,a,b+8,a+8)
    else indices.push(a,b,a+8,b,b+8,a+8)
  }
  for(let i=1;i<=6;i++)indices.push(0,i+1,i,last,last+i,last+i+1)
  const hull=new BufferGeometry()
  hull.setAttribute('position',new Float32BufferAttribute(position,3))
  hull.setIndex(indices)
  return hull
}

export const speed=5.4
export function createGalleonMotion(sea:ReturnType<typeof createBluewater>){
  const probe=createSpectralProbe(sea.waves.bands.map(b=>b.spectrum),{maxModes:768})
  const hull=displacementHull()
  const body=new Group(),root=new Group(),inverse=new Matrix4()
  body.rotation.order=root.rotation.order='YXZ'
  const mass=1025*createFloat(body,{hull}).pressure(()=>({height:0}))!.volume
  const boat=createFloat(body,{hull,mass,density:1025,inertia:new Vector3(77,87,14).multiplyScalar(mass),
    hullDamping:{linear:1.55,angular:1.55}})
  hull.dispose()
  // Pressure varies slowly across a ship this size. Interpolate one
  // moving grid of wave samples for all vertices and four physics ticks.
  const heights=new Float32Array(21)
  const clamp=(x:number,max:number)=>Math.min(max,Math.max(0,x))
  function sample(x:number,z:number){
    const u=clamp(1+x/4.6,1.99999),v=clamp(3+(z-body.position.z)/5.3,5.99999)
    const i=Math.floor(u)+3*Math.floor(v)
    const line=(j:number)=>heights[j]+(u%1)*(heights[j+1]-heights[j])
    return {height:line(i)+(v%1)*(line(i+3)-line(i))}
  }
  const dt=1/30
  let tick=-180,elapsed=0
  const previous=new Group()
  const bow=new Vector3()
  let clearance=0,impact=0,green=0,film=0,lastHeight=0
  const history=new Float32Array(96*20)
  const stern=new Vector3()
  function advance(){
    const t=tick*dt,z=speed*t
    previous.position.copy(body.position)
    previous.quaternion.copy(body.quaternion)
    for(let i=0;i<heights.length;i++){
      heights[i]=probe.sample((i%3-1)*4.6,z+(Math.floor(i/3)-3)*5.3,t,{modeLimit:192}).height
    }
    // Prescribed course and speed. Leave heave, pitch and roll free.
    body.position.x=boat.velocity.x=boat.velocity.z=boat.angularVelocity.y=0
    body.position.z=z
    body.rotation.y=0
    boat.angularVelocity.z-=dt*.066*(1+.36*Math.sin(.81*t))
    boat.step(dt,sample)
    // Remove the solver's small lateral and fore-aft drift before
    // sampling the launch points on the prescribed course.
    body.position.set(0,body.position.y,z)
    body.updateMatrixWorld()
    // Relative entry velocity drives both the spray curtain and the
    // reservoir of water trapped between the waist bulwarks.
    bow.set(0,0,13).applyMatrix4(body.matrixWorld)
    const surface=probe.sample(bow.x,bow.z,t,{modeLimit:384})
    const next=bow.y-surface.height
    const closing=(clearance-next)/dt
    clearance=next
    const slam=clamp((closing-.5)*.18,1)*clamp((.9-clearance)*.64,1)
    impact=Math.max(impact*Math.exp(-dt*2.7),slam)
    green=Math.max(green*Math.exp(-dt*.84),clamp((impact*.94-clearance-1.52)*.65,1))
    // Store the launch frame, so airborne water cannot turn with the hull.
    const row=((tick%96+96)%96)*20
    history.set(body.matrixWorld.elements,row)
    history[row+3]=impact
    history[row+7]=surface.height
    history[row+11]=green
    history[row+15]=clearance
    stern.set(0,0,-14).applyMatrix4(body.matrixWorld)
    history[row+16]=stern.y-probe.sample(stern.x,stern.z,t,{modeLimit:384}).height
    // The keel remains wet after the breaking crest has passed. Carry
    // the vertical velocity of the stem into each detaching stream.
    film=Math.max(film*Math.exp(-dt*.76),clamp((1.48-clearance)*.64,1))
    history[row+17]=film
    history[row+18]=(bow.y-lastHeight)/dt
    lastHeight=bow.y
    history[row+19]=body.position.y-previous.position.y
    tick++
  }
  function step(seconds:number){
    elapsed+=Math.min(.05,seconds)
    const count=Math.floor(elapsed/dt+1e-9)
    while(tick<=count+1)advance()
    const f=elapsed/dt-count
    root.position.lerpVectors(previous.position,body.position,f)
    root.position.set(0,root.position.y,speed*elapsed)
    root.quaternion.slerpQuaternions(previous.quaternion,body.quaternion,f)
    root.updateMatrixWorld()
    inverse.copy(root.matrixWorld).invert()
  }
  step(0)
  return {step,root,inverse,mass,history,get impact(){return impact},get green(){return green},get time(){return elapsed},
    // A neighbouring chase boat follows the long swell, not chop.
    ride:(x:number,z:number)=>probe.sample(x,z,elapsed,{modeLimit:77}).height,
    elevation:(x:number,z:number)=>probe.sample(x,z,elapsed).height}
}
