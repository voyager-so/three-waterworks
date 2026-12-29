import {InstancedBufferAttribute,InstancedBufferGeometry,Mesh,MeshBasicNodeMaterial,PlaneGeometry,
  Vector3,type Group,type Scene,type Node} from 'three/webgpu'
import {attribute,cameraWorldMatrix,positionGeometry,uniform,uv,varying,wgslFn} from 'three/tsl'

// Latch each release in world space. A curtain shed on the upstream
// side must fall back through its own arc even as the wagon turns.
const eject=wgslFn(`fn fordCurtain(q:vec3f,start:vec4f,velocity:vec4f,time:f32,cam:mat4x4f)->vec4f{
  let t=clamp(time-start.w,0.,.73);
  let fall=1.-exp(-t*1.8);
  let center=start.xyz+velocity.xyz*vec3f(fall/1.8,t,fall/1.8)-vec3f(0.,4.905*t*t,0.);
  let speed=velocity.xyz*vec3f(1.-fall,1.,1.-fall)-vec3f(0.,9.81*t,0.);
  let drift=vec2f(dot(cam[0].xyz,speed),dot(cam[1].xyz,speed));
  let axis=drift/max(.01,length(drift));
  let d=q.xy*velocity.w+axis*dot(q.xy,axis)*min(.164,.016*length(drift));
  let fade=(1.-smoothstep(.36,.71,t))*smoothstep(0.,.003,velocity.w);
  return vec4f(center+d.x*cam[0].xyz+d.y*cam[1].xyz,fade);
}`)

export function fordCurtains(scene:Scene){
  const g=new InstancedBufferGeometry(),plane=new PlaneGeometry(),clock=uniform(0)
  const n=48*48
  const origins=new InstancedBufferAttribute(new Float32Array(n*4),4)
  const speeds=new InstancedBufferAttribute(new Float32Array(n*4),4)
  g.setAttribute('position',plane.attributes.position)
  g.setIndex(plane.index)
  g.setAttribute('uv',plane.attributes.uv)
  g.setAttribute('release',origins)
  g.setAttribute('velocity',speeds)
  g.instanceCount=n
  const m=new MeshBasicNodeMaterial({transparent:true,depthWrite:false})
  const drop=eject({q:positionGeometry,start:attribute('release','vec4'),velocity:attribute('velocity','vec4'),
    time:clock,cam:cameraWorldMatrix}) as Node<'vec4'>
  m.positionNode=drop.xyz
  m.color.setRGB(.99,1.18,1.22)
  m.opacityNode=uv().sub(.5).length().mul(2).oneMinus().max(0).mul(varying(drop.w)).mul(.83)
  const mesh=new Mesh(g,m)
  mesh.name='Ford wheel curtains'
  mesh.frustumCulled=false
  mesh.renderOrder=4
  scene.add(mesh)
  const p=new Vector3(),v=new Vector3()
  let cursor=0,seed=172
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const carried=[0,0,0,0]
  return {
    step(root:Group,t:number,speed:number){
      clock.value=t
      let wheel=0
      for(const side of [-1,1])for(const end of [-1,1]){
        p.set(.8*side,.04,1.3*end).applyQuaternion(root.quaternion).add(root.position)
        const depth=Math.min(1,Math.max(0,(-p.y-.019*p.z)/.26))
        const load=carried[wheel]=Math.max(depth,carried[wheel]*.979)
        wheel++
        for(let i=0;i<12;i++){
          const jet=i<8&&depth>.02
          const j=cursor++%n
          const strength=Math.min(1,Math.abs(speed)/6)
          const angle=rand()*2.54-1.27
          p.set(side*(.91+rand()*.045),jet?.39+.12*rand():.428+.4*Math.cos(angle),
            end*1.3+(jet?.39*Math.sign(speed):.41*Math.sin(angle)))
          p.applyQuaternion(root.quaternion).add(root.position)
          const kick=strength*depth
          if(jet)v.set(side*(.86+rand()*2.66)*kick,(1.24+rand()*3.17)*kick,speed*(.48+rand()*.56))
          else v.set(side*rand()*.56,rand()*.36-.57,speed*(.56+rand()*.51))
          v.applyQuaternion(root.quaternion)
          origins.setXYZW(j,p.x,p.y,p.z,t)
          speeds.setXYZW(j,v.x,v.y,v.z,jet?kick*(.014+rand()**2*.061):load*(.005+rand()*.027))
        }
      }
      origins.needsUpdate=speeds.needsUpdate=true
    },
    show(enabled:boolean){mesh.visible=enabled},
    dispose(){scene.remove(mesh);g.dispose();m.dispose()},
  }
}
