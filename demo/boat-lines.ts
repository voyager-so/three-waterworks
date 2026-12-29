import {
  BufferGeometry,Color,DoubleSide,Float32BufferAttribute,Mesh,MeshBasicNodeMaterial,
  Vector3,type Node,type Object3D,
} from 'three/webgpu'
import {
  attribute,cameraPosition,cameraProjectionMatrix,cameraViewMatrix,modelWorldMatrix,
  positionGeometry,screenSize,varying,wgslFn,
} from 'three/tsl'
import {Batch,type Tint} from './assets-geometry'

// Extrude perpendicular to the line of sight in the boat's rigid local
// frame. Pad each edge by a pixel, then integrate the real diameter over
// the pixel footprint. Even a wire narrower than a pixel returns energy.
const expand=wgslFn(`fn extendWire(q:vec3f,rod:vec4f,eye:vec3f,m:mat4x4f,
    view:mat4x4f,projection:mat4x4f,height:f32)->vec4f{
  let p=m*vec4f(q,1.);
  let ray=transpose(mat3x3f(m[0].xyz,m[1].xyz,m[2].xyz))*(eye-p.xyz);
  let side=cross(ray,rod.xyz);
  let pixel=2.*abs((view*p).z)/max(1.,height*projection[1].y);
  let radius=abs(rod.w);
  let halfWidth=radius+pixel;
  let offset=side*inverseSqrt(max(dot(side,side),1.e-14))*halfWidth*sign(rod.w);
  return vec4f(q+offset,radius/halfWidth);
}`)
const cover=wgslFn(`fn wireCoverage(x:f32,r:f32)->f32{
  let dx=max(.0001,length(vec2f(dpdx(x),dpdy(x))));
  return saturate(min(2.*r,r+.5*dx-abs(x))/dx);
}`)

export class BoatLines{
  private positions:number[]=[]
  private rods:number[]=[]
  private colors:number[]=[]
  private indices:number[]=[]
  constructor(readonly limit:number){}
  add(a:Vector3,b:Vector3,r:number,end:number,tint:Tint){
    const axis=b.clone().sub(a).normalize(),color=new Color().set(tint)
    const first=this.positions.length/3
    for(const p of [a,b])for(const side of [-1,1]){
      this.positions.push(p.x,p.y,p.z)
      this.rods.push(axis.x,axis.y,axis.z,side*(p===a?r:end))
      this.colors.push(color.r,color.g,color.b)
    }
    this.indices.push(first,first+1,first+2,first+2,first+1,first+3)
  }
  install(root:Object3D){
    const geometry=new BufferGeometry()
    geometry.setAttribute('position',new Float32BufferAttribute(this.positions,3))
    geometry.setAttribute('rod',new Float32BufferAttribute(this.rods,4))
    geometry.setAttribute('color',new Float32BufferAttribute(this.colors,3))
    geometry.setIndex(this.indices)
    const paint=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide})
    paint.forceSinglePass=true
    const rod=attribute('rod','vec4')
    const wire=expand(positionGeometry,rod,cameraPosition,modelWorldMatrix,cameraViewMatrix,
      cameraProjectionMatrix,screenSize.y) as Node<'vec4'>
    paint.positionNode=wire.xyz
    paint.opacityNode=cover(varying(rod.w.sign()),varying(wire.w)) as Node<'float'>
    paint.colorNode=attribute('color','vec3').mul(.69)
    const mesh=new Mesh(geometry,paint)
    mesh.name='Standing rigging and guard wires'
    root.add(mesh)
    return ()=>{mesh.removeFromParent();geometry.dispose();paint.dispose()}
  }
}

export class Hardware extends Batch{
  constructor(triangles?:number,private readonly lines?:BoatLines){super(triangles)}
  override rod(a:Vector3,b:Vector3,r:number,tint:Tint,end=r,n=8){
    if(this.lines&&Math.max(r,end)<=this.lines.limit&&a.distanceToSquared(b)>144*r*r){
      this.lines.add(a,b,r,end,tint)
    }else super.rod(a,b,r,tint,end,n)
  }
}
