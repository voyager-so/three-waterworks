import {DoubleSide,InstancedBufferAttribute,InstancedBufferGeometry,Mesh,MeshBasicNodeMaterial,
  PlaneGeometry,type Node,type Scene} from 'three/webgpu'
import {attribute,cameraWorldMatrix,positionGeometry,screenSize,uniform,uv,varying,vec3,wgslFn} from 'three/tsl'

// Two world-locked volumes. Cross-fade at their boundaries so camera
// motion reveals new drops without dragging the rain with the lens.
const flight=wgslFn(`fn squall(r:vec4f,corner:vec2f,t:f32,cam:mat4x4f,sun:vec3f)->vec4f{
  let veil=r.w<.044;
  let extent=select(34.,134.,r.w<.62);
  let velocity=vec3f(6.7,-8.1,12.6)+vec3f(1.8*r.y,-1.8*r.w,r.z);
  let flow=select(velocity,vec3f(5.,-.34,9.),veil);
  let eye=cam[3].xyz;
  let center=(fract(r.xyz+(flow*t-eye)/extent)-.5)*extent;
  let ray=normalize(center);
  let dist=length(center);
  let alpha=(1.-smoothstep(.34,.49,dist/extent))*smoothstep(2.,7.,dist);
  let scatter=pow(saturate(dot(sun,ray)),6.);
  let across=normalize(cross(ray,velocity)+.00001);
  let width=.006+.019*r.x+.00034*dist;
  let streak=across*corner.x*width+velocity*corner.y*(.012+.021*r.z);
  let billow=cam[0].xyz*corner.x*10.+cam[1].xyz*corner.y*6.;
  let p=eye+center+select(streak,billow,veil);
  let height=smoothstep(-1.,4.,p.y)*(1.-smoothstep(14.,26.,p.y));
  let gain=select(.048+.093*r.z+.061*scatter,height*(.014+.072*scatter),veil);
  return vec4f(p,gain*alpha);
}`)
const streak=wgslFn(`fn rainLight(st:vec2f,r:vec4f)->f32{
  let q=st-.5;
  let shape=1.-smoothstep(.01,.49,length(q));
  let wisp=.61+.23*sin(q.x*16.+q.y*6.+r.x*30.)+.12*sin(q.y*33.+r.y*63.);
  return select(shape,shape*wisp,r.w<.044);
}`)

// A shallow meniscus on the front glass. A dim upper arc and a soft
// inverted highlight move together as a heavy bead starts to slide.
const bead=wgslFn(`fn glassPoint(r:vec4f,corner:vec2f,t:f32,size:vec2f)->vec4f{
  let age=fract(t*(.18+.16*r.w)+r.z);
  let radius=.012+.063*pow(r.w,3.);
  let travel=smoothstep(.34,.93,age)*radius*(.6+5.*r.w);
  let slide=vec2f(.017*sin(21.*r.x+travel*12.),-travel);
  let center=r.xy*2.-1.+slide;
  return vec4f(center+corner*radius*vec2f(size.y/size.x,1.16+age*.4),0.,1.);
}`)
const meniscus=wgslFn(`fn beadLight(r:vec4f,st:vec2f,t:f32)->vec2f{
  let age=fract(t*(.18+.16*r.w)+r.z);
  let life=smoothstep(0.,.062,age)*(1.-smoothstep(.56,1.,age));
  let q=(st-.5)*2.;
  let d=length(q)+.045*sin(q.x*7.+r.x*16.);
  let arc=exp(-17.*(d-.64)*(d-.64));
  let glow=exp(-8.*dot(q-vec2f(.19,-.42),q-vec2f(.19,-.42)));
  return vec2f(.016+glow*.89,life*(.18*arc+.145*glow)*(1.-smoothstep(.75,1.,d)));
}`)

export function squall(scene:Scene,sun:Node<'vec3'>,key:Node<'color'>){
  const clock=uniform(0),wet=uniform(0),storm=uniform(1)
  const base=new PlaneGeometry()
  let seed=319
  function field(count:number){
    const geo=new InstancedBufferGeometry()
    geo.setIndex(base.index)
    geo.setAttribute('position',base.attributes.position)
    geo.setAttribute('uv',base.attributes.uv)
    const drops=Float32Array.from({length:count*4},()=> (seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
    geo.setAttribute('seed',new InstancedBufferAttribute(drops,4))
    geo.instanceCount=count
    const m=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide,forceSinglePass:true})
    const mesh=new Mesh(geo,m)
    mesh.frustumCulled=false
    scene.add(mesh)
    return mesh
  }
  const rain=field(14500),glass=field(53)
  const r=attribute('seed','vec4')
  const p=flight(r,positionGeometry.xy,clock,cameraWorldMatrix,sun) as Node<'vec4'>
  rain.material.positionNode=p.xyz
  rain.material.colorNode=vec3(.27,.38,.49).add(key.mul(.72))
  rain.material.opacityNode=varying(p.w).mul(streak(uv(),varying(r)) as Node<'float'>).mul(storm)
  rain.renderOrder=5
  glass.material.vertexNode=bead(r,positionGeometry.xy,clock,screenSize) as Node<'vec4'>
  const light=meniscus(varying(r),uv(),clock) as Node<'vec2'>
  glass.material.depthTest=false
  glass.material.colorNode=vec3(light.x)
  glass.material.opacityNode=light.y.mul(wet)
  glass.renderOrder=8
  return {
    update(t:number,side:boolean,dusk:boolean,green:number){
      clock.value=t
      glass.visible=side
      wet.value=.43+.91*green
      storm.value=dusk?.23:1
    },
    dispose(){
      for(const mesh of [rain,glass]){
        mesh.removeFromParent()
        mesh.material.dispose()
        mesh.geometry.dispose()
      }
      base.dispose()
    },
  }
}
