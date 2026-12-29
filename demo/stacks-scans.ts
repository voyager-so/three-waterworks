import {Vector3,type DataTexture,type Texture} from 'three/webgpu'
import {bakeTown} from './town-light'
import {clearanceMap} from './assets-camera'
import {rockBatch,shape} from './materials/bay-rock'
import type {ShoreMeshes} from './materials/bay-maps'
import {coveSun,stacks,tidalBed} from './tidal-bed'

export const stackSun=new Vector3(...coveSun)
const {abs,cos,sin,max,min}=Math

// The sill and inlet remain fixed. Retract just the low skirt onto the
// dry cores of the solver's lobes, preserving overhangs higher up.
function foot(p:Vector3,x:number,z:number){
  if(p.y>=1.72||tidalBed(p.x,p.z)>.12)return
  const dx=x-p.x,dz=z-p.z
  let k=0
  while(k<1&&tidalBed(p.x+k*dx,p.z+k*dz)<.12)k+=1/48
  k*=min(1,(1.72-p.y)/.82)
  p.x+=k*dx
  p.z+=k*dz
}

export function scannedStacks(source:ShoreMeshes,maps:Texture[],high:boolean,sunDepth?:DataTexture){
  const {cliff,farCliff,rock,farRock}=source
  // Follow the fault round the arch, with the original cliff toe forming
  // the soffit. Offset the seaward face so the two skylines interlock.
  const walls=[1,-1].map(side=>shape(high?cliff:farCliff,p=>{
    const angle=side*p.x*.065
    const radius=4.46+.37*p.y+.083*sin(2.7*p.x)
    const x=-.5+radius*sin(angle)
    const weather=.14*sin(1.5*x)+.085*cos(3.1*x+.7*p.z)+.05*sin(7*x+1.7*p.z)
    const y=-.51+(5.22+.23*p.y)*cos(angle)+weather+.09*p.z+.034*p.y*abs(x)+.036*p.y*sin(1.6*x+1.4)
    // Tuck the cut ends into the layered legs.
    const z=-4+side*(.4+.32*p.z)*min(1,max(.1,(y-.4)*.37))+.14*sin(1.86*x)
    const leg=x<-.5?-6.3:5.3
    const tuck=min(1,max(0,(abs(p.x)-11.8)/7))
    p.set(x+tuck*(leg-x-.74*Math.sign(leg)),y-.93*tuck,z+tuck*(-4-z)*.9)
    foot(p,leg,-4)
  }))
  // The scan spans 41 m horizontally and 9 m vertically. A turn
  // around a 3 m pier therefore covers about 2 m of its height.
  for(const [x,z,rx,rz] of stacks.slice(0,4)){
    const side=Math.sign(x)
    const outer=abs(x+.5)>6
    for(let j=0;j<(outer?2:3);j++){
      walls.push(shape(high&&!outer&&j===1?cliff:farCliff,p=>{
        const a=.167*p.x+side*(2.7+j*1.87)
        const y=-.48+(j*1.51+.289*p.y)*(outer?.83:1)+.26*sin(a+x)+.08*p.z+.12*side*sin(j)
        const edge=min(1,(20.6-abs(p.x))*.4)
        const crown=max(.06,1-.31*max(0,p.y-5.2))
        const r=((outer?.98:.83)+.061*p.z+.08*cos(a*3+j))*edge*crown
        p.set(x+r*rx*sin(a)-.119*y*side,y-.33*(1-edge),z+r*rz*cos(a))
        foot(p,x,z)
      }))
    }
  }
  for(const side of [-1,1])for(let j=0;j<2;j++){
    walls.push(shape(farCliff,p=>{
      const z=-4-33*j-side*.96*p.x
      const x=side*(17+.18*max(0,-z-14)-p.z*.84+1.12*sin(z*.29))
      const shoulder=1.23+.16*cos(.23*z+side)+.083*sin(.76*z)+.046*sin(1.81*z)
      const y=-5+p.y*shoulder*min(1,(z+58)/38,(20.6-abs(p.x))*.16)
      p.set(x,y,z)
    }))
  }
  const reefs=stacks.slice(4).map(([x,z,rx,rz,rise],i)=>shape(high&&z>0?rock:farRock,p=>{
    const a=.69+(i+4)*2.12+(z>0&&x<0?1.7:0)
    const u=p.x+.18,v=p.z+.19
    if(z>0){
      // Keep the scanned crown broad, burying the entire loose apron
      // beneath the local sand even on the downhill side of the reef.
      const scale=min(rx,rz)
      const spread=(1.16-.46*p.y)/max(1,.93*Math.hypot(u,v))
      const dx=rx*spread*(cos(a)*u+sin(a)*v)
      const dz=rz*spread*(cos(a)*v-sin(a)*u)
      const y=tidalBed(x,z)+scale*(p.y-.85)
      const floor=tidalBed(x+dx,z+dz)
      p.set(x+dx,min(y,floor+scale*(p.y-.54)),z+dz)
      if(p.z<0)foot(p,x,z)
      return
    }
    const relief=max(0,p.y-.31)*rise*.59
    const y=rise*1.33*(p.y-.48)+tidalBed(x,z)-rise*.58
    p.set(x+rx*(cos(a)*u+sin(a)*v),y,z+rz*(cos(a)*v-sin(a)*u))
    const bed=tidalBed(p.x,p.z)
    p.y=min(y,bed+min(relief,max(0,bed-.105*p.z)*.46))
    if(p.z<0)foot(p,x,z)
  }))
  for(const [x,z,rx,rz] of stacks.slice(0,4)){
    const side=Math.sign(x)
    const outer=abs(x+.5)>6
    // Fold the thin ground apron into the rubble beneath each slab.
    // Offset and tilt the broken shoulders along the line of the arch.
    for(let j=0;j<(outer?3:4);j++){
      const a=1.38*x+j*2.4
      reefs.push(shape(high&&j===3?rock:farRock,p=>{
        const u=p.x+.18,v=p.z+.19
        const shoulder=min(1,max(.12,(p.y-.2)*4))
        const spread=(outer?.86:j===3?.66:.79)*shoulder/max(1,.84*Math.hypot(u,v))
        const y=(outer?.75:1.48)*j+(p.y-.24)*(outer?1.56:2.35)+.28*u+.17*v
        const lean=side*.165*y
        p.set(x+rx*spread*(cos(a)*u+sin(a)*v)-lean,y,z+rz*spread*(cos(a)*v-sin(a)*u))
        foot(p,x,z)
      }))
    }
  }
  for(const [x,z,r,h] of [[-10,-66,5,7],[-15,-68,7,4.4],[9,-71,3.7,6.7],[14,-76,2.4,4.1],[-5,-152,6,6]]){
    reefs.push(shape(farRock,p=>p.set(x+p.x*r,(p.y-.68)*h*1.85,z+p.z*r)))
  }
  const meshes=[rockBatch(walls,maps,0),rockBatch(reefs,maps,2)]
  const triangles=meshes.map(m=>m.geometry.toNonIndexed())
  if(sunDepth)bakeTown(triangles,stackSun,sunDepth)
  const floors=triangles.map(g=>clearanceMap(g,1.46))
  for(const g of triangles)g.dispose()
  return {meshes,cameraFloor:(x:number,z:number)=>max(floors[0](x,z),floors[1](x,z))}
}
