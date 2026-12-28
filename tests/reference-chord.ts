import {type PerspectiveCamera,type Quaternion,Vector3 as V} from 'three/webgpu'

// Independent ray reference. Unproject through Three's camera and solve the
// world-space quadratic in principal coordinates, in double precision.
export function referenceChord(camera:PerspectiveCamera,center:V,radii:V,rotation:Quaternion,
  u:number,v:number,radius:number,barrier:number){
  const ray=new V(2*u-1,1-2*v,.5).unproject(camera).sub(camera.position)
  ray.divideScalar(ray.dot(camera.getWorldDirection(new V())))
  const inv=rotation.clone().invert()
  const p=camera.position.clone().sub(center).applyQuaternion(inv).divide(radii)
  const d=ray.clone().applyQuaternion(inv).divide(radii)
  const a=d.lengthSq(),b=d.dot(p),c=p.lengthSq()-radius**2
  const disc=b*b-a*c
  if(disc<=0)return {depth:0,path:0}
  const depth=Math.max(camera.near,(-b-Math.sqrt(disc))/a)
  const back=Math.min(camera.far,barrier,(-b+Math.sqrt(disc))/a)
  const weight=(disc/(a*radius**2))**2.5*2/(Math.PI*1.21**3)
  return back>depth?{depth,path:(back-depth)*ray.length()*weight}:{depth:0,path:0}
}
