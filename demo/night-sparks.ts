import {
  AdditiveBlending,DynamicDrawUsage,InstancedBufferAttribute,InstancedBufferGeometry,Mesh,MeshBasicNodeMaterial,
  PlaneGeometry,type Node,type Scene,type Vector3,
} from 'three/webgpu'
import {attribute,cameraWorldMatrix,positionGeometry,uv,vec3,vec4,uniform,varying,wgslFn} from 'three/tsl'
import {swellWGSL} from '../src/waves'

const level=wgslFn(`fn sparkElevation(p:vec2f,t:f32)->f32{
  var swell=vec3f(0.);
  ${swellWGSL('reef')}
  return .22*swell.x;
}`)

// Each immersed blade sheds two curling vortices. Integrate luminous
// tracers at the stroke tick so seeking and skipping draws agree.
export function bladeSparks(scene:Scene){
  const count=3072
  const pos=new InstancedBufferAttribute(new Float32Array(count*4),4).setUsage(DynamicDrawUsage)
  const motion=new Float32Array(count*4)
  const quad=new PlaneGeometry(),g=new InstancedBufferGeometry()
  g.setIndex(quad.index)
  g.setAttribute('position',quad.attributes.position)
  g.setAttribute('uv',quad.attributes.uv)
  g.setAttribute('spark',pos)
  g.instanceCount=count
  const m=new MeshBasicNodeMaterial({transparent:true,blending:AdditiveBlending,depthWrite:false})
  const a=attribute('spark','vec4')
  const size=a.w.min(1).sqrt()
  const offset=cameraWorldMatrix.mul(vec4(positionGeometry.xy,0,0)).xyz
  const clock=uniform(0),elevation=level(a.xz,clock) as Node<'float'>
  m.positionNode=a.xyz.add(vec3(0,elevation,0)).add(offset.mul(.035).mul(size))
  const gain=uniform(1),r=uv().sub(.5).length().mul(2)
  const radial=r.mul(r).negate()
  const core=radial.mul(19).exp()
  m.colorNode=vec3(.03,.88,4.8).add(vec3(.58,1.64,1.8).mul(core))
  m.opacityNode=core.add(radial.mul(5).exp().mul(.16)).mul(varying(a.w)).mul(gain)
  const mesh=new Mesh(g,m)
  mesh.name='Blade eddies'
  mesh.frustumCulled=false
  mesh.renderOrder=3
  scene.add(mesh)
  let head=0,state=341
  const rand=()=> (state=Math.imul(state,1664525)+1013904223>>>0)/4294967296
  return {
    shed(p:Vector3,u:number,v:number,side:number){
      for(let j=0;j<34;j++){
        const i=head%count,k=i*4
        head++
        const t=rand()*Math.PI*2,r=.18*Math.sqrt(rand())
        const dx=Math.cos(t)*r,dz=Math.sin(t)*r
        pos.setXYZW(i,p.x+dx,0,p.z+dz,.43+1.14*rand())
        motion[k]=-u*.32+v*side*.47+4*dz*side
        motion[k+1]=-v*.32-u*side*.47-4*dx*side
        motion[k+2]=rand()**5*1.46
        motion[k+3]=0
      }
    },
    step(t:number){
      clock.value=t
      for(let i=0;i<count;i++){
        const life=pos.getW(i)
        if(life<=0)continue
        const k=4*i,x=pos.getX(i)+motion[k]/60,z=pos.getZ(i)+motion[k+1]/60
        motion[k]*=.966
        motion[k+1]*=.966
        motion[k+2]-=9.81/60
        motion[k+3]=Math.max(0,motion[k+3]+motion[k+2]/60)
        pos.setXYZW(i,x,.009+motion[k+3],z,Math.max(0,life-.013))
      }
      pos.needsUpdate=true
    },
    update(glow:number){mesh.visible=glow>0;gain.value=glow},
    dispose(){mesh.removeFromParent();g.dispose();m.dispose()},
  }
}
