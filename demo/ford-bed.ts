import {Mesh,MeshBasicMaterial,PlaneGeometry,type Object3D} from 'three/webgpu'
import {meshBed,createRiverState} from '../src'

export const fordGrid={width:320,height:224,dx:.125,upstreamExtension:0,downstreamExtension:0}
export const fordGrade=.019
export function ramp(t:number){t=Math.max(0,Math.min(1,t));return t*t*(3-2*t)}
export function fordBed(x:number,z:number){
  const {sin,cos,abs}=Math
  const outside=ramp((abs(z)-2.1)/2.3)
  const channel=abs(x+.56*outside*sin(z*.42))
  const river=-.49-fordGrade*z+.083*sin(.73*x+.18*z)+.034*cos(z*1.6)
  const bank=ramp((channel-3.6)/7.1)
  const ridges=.14*sin(1.12*x-.45*z)+.24*cos(.54*x+.87*z)+.066*sin(2.33*x+1.32*z)
  const rough=.023*sin(x*4+sin(z*3))+.016*cos(4.7*z+sin(x*1.45))
  const ruts=-.04*Math.exp(-(((abs(z)-.8)/.22)**2))
  const edge=1-ramp((abs(x)-14)/5.5)
  return river*(1-bank)+.95*bank+edge*(rough+outside*ridges*(1-.7*bank)+ruts)
}

export function createFordTerrain(solids?:Object3D){
  const {width,height,dx}=fordGrid
  const geometry=new PlaneGeometry((width-1)*dx,(height-1)*dx,width-1,height-1).rotateX(-Math.PI/2)
  const p=geometry.attributes.position
  for(let i=0;i<p.count;i++)p.setY(i,fordBed(p.getX(i),p.getZ(i)))
  geometry.computeVertexNormals()
  // Use the triangle mesh itself as the hydraulic collision input. The
  // caller can replace the ground with an imported static collision mesh.
  const proxy=new Mesh(geometry,new MeshBasicMaterial())
  const bed=meshBed(proxy,{...fordGrid,fallback:-3})
  proxy.material.dispose()
  if(solids){
    const rock=meshBed(solids,{...fordGrid,fallback:-3})
    for(let i=0;i<bed.length;i++)bed[i]=Math.max(bed[i],rock[i])
  }
  const levels=new Float32Array(bed.length)
  for(let i=0;i<bed.length;i++)levels[i]=-fordGrade*(Math.floor(i/width)+.5-height*.5)*dx
  return {geometry,bed,state:createRiverState(bed,levels,{velocityZ:1.06})}
}
