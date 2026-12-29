import {BufferAttribute,DoubleSide,InstancedBufferGeometry,Mesh,MeshBasicNodeMaterial,StorageBufferAttribute,Vector4,
  type Node,type Scene,type WebGPURenderer} from 'three/webgpu'
import {Fn,instanceIndex,positionGeometry,storage,uint,uniform,varying,vec2,vec3,wgslFn} from 'three/tsl'

const move=wgslFn(`fn driftStep(a:vec4f,c:vec4f,seed:f32,t:f32,dt:f32,g:vec4f)->vec4f{
  let age=a.w+dt;
  let v=c.yz/max(.045,c.x);
  let next=a.xy+dt*v;
  let spin=atan2(v.x,v.y+.0001);
  let delta=spin-a.z;
  let angle=a.z+dt*(2.8*sin(delta)+.48*sin(t*2.7+seed));
  let limit=g.xy*g.z*.5-vec2f(.47);
  if(any(abs(next)>limit)||age>19.+8.*fract(seed*.617)||c.x<.018){
    let x=fract(seed*.4523+floor(t*.57)*.4287)-.5;
    return vec4f(x*6.7+g.w,select(-limit.y+.46,-17.68,g.w==0.),seed,0.);
  }
  return vec4f(next,angle,age);
}`)

// Interpolate stage at the leaf, including its folded tip. The solver
// transports the centre only, so the blade can turn in a reverse current.
const pose=wgslFn(`fn driftPose(a:vec4f,p:vec3f,seed:f32,uv:vec2f,c:vec4f,e:vec4f,n:vec4f,d:vec4f,g:vec4f)->vec4f{
  let level=vec4f(c.w,e.w,n.w,d.w)+vec4f(c.x,e.x,n.x,d.x);
  let h=mix(mix(level.x,level.y,uv.x),mix(level.z,level.w,uv.x),uv.y);
  let slope=clamp(vec2f(level.y-level.x,level.z-level.x)/g.z,vec2f(-.46),vec2f(.46));
  let alpha=smoothstep(.08,.53,a.w)*(1.-smoothstep(18.,19.,a.w-8.*fract(seed*.617)));
  let size=(.68+.79*fract(seed*.754))*alpha;
  let offset=mat2x2f(cos(a.z),-sin(a.z),sin(a.z),cos(a.z))*p.xz*size;
  let point=vec3f(a.x+offset.x,h+.012+size*p.y+dot(offset,slope),a.y+offset.y);
  return vec4f(point,fract(seed*.381)*.61+.56);
}`)

// The curled halves catch different amounts of light. Fade the fine
// veins as the leaf recedes below a few pixels across.
const blade=wgslFn(`fn leafBlade(p:vec3f,hue:f32)->vec3f{
  let span=max(.001,fwidth(p.x));
  let midrib=1.-smoothstep(.001,.002+span,abs(p.x));
  let veins=pow(.5+.5*cos(245.*(p.z-.77*abs(p.x))),7.);
  let contrast=1.-smoothstep(.003,.016,span);
  let body=mix(vec3f(.38,.063,.014),vec3f(1.04,.51,.041),smoothstep(.56,1.18,hue));
  let turn=.66+.36*smoothstep(-span,span,p.x);
  return body*turn*(1.+(.35*midrib-.23*veins)*contrast);
}`)

export function drift(scene:Scene,state:StorageBufferAttribute,width:number,height:number,dx:number,flood=false){
  const count=flood?76:195
  const g=new InstancedBufferGeometry()
  const vertices:number[]=[]
  for(const side of [-1,1]){
    const a=flood?.036:.045,b=flood?.236:.086
    const edge=(i:number)=>[a*side*(flood?1:Math.sin(Math.PI*i/6)*(i%2?.83:1)),.014,(i/3-1)*b]
    for(let i=0;i<6;i++){
      const l=(i/3-1)*b,h=((i+1)/3-1)*b
      vertices.push(0,0,l,...edge(i),...edge(i+1),0,0,l,...edge(i+1),0,0,h)
    }
  }
  g.setAttribute('position',new BufferAttribute(new Float32Array(vertices),3))
  g.instanceCount=count
  const grid=uniform(new Vector4(width,height,dx,flood?0:3.1))
  const tracks=new StorageBufferAttribute(count,4)
  const time=uniform(0),delta=uniform(0)
  for(let i=0;i<count;i++){
    const z=(i*.381966%1-.5)*(flood?30:54)
    tracks.setXYZW(i,(flood?0:3.9*Math.sin(.14*z+.45))+(i*.7234%1-.5)*6.4,z,i,1+i%15)
  }
  const water=storage(state,'vec4').toReadOnly()
  const bodies=storage(tracks,'vec4')
  const cell=(p:Node<'vec2'>)=>p.div(dx).add(vec2(width/2-.5,height/2-.5)).clamp(vec2(0),vec2(width-2,height-2))
  const at=(uv:Node<'vec2'>)=>water.element(uint(uv.y).mul(uint(width)).add(uint(uv.x)))
  const seed=instanceIndex.toFloat().add(1)
  const advect=Fn(()=>{
    const a=bodies.element(instanceIndex)
    a.assign(move(a,at(cell(a.xy).round()),seed,time,delta,grid))
  })().compute(count).setName('Surface drift')
  const a=storage(tracks,'vec4').toReadOnly().element(instanceIndex)
  const u=cell(a.xy)
  const point=pose(a,positionGeometry,seed,u.fract(),at(u),at(u.add(vec2(1,0))),at(u.add(vec2(0,1))),
    at(u.add(1)),grid) as Node<'vec4'>
  const m=new MeshBasicNodeMaterial({side:DoubleSide})
  m.positionNode=point.xyz
  m.colorNode=flood?vec3(.29,.142,.054).mul(varying(point.w))
    :blade(varying(positionGeometry),varying(point.w)) as Node<'vec3'>
  const mesh=new Mesh(g,m)
  mesh.frustumCulled=false
  mesh.name=flood?'Splinters':'Fallen leaves'
  scene.add(mesh)
  return {
    step(renderer:WebGPURenderer,dt:number){
      time.value+=dt
      delta.value=dt
      renderer.compute(advect)
    },
    dispose(){
      scene.remove(mesh)
      tracks.dispose();g.dispose();m.dispose();advect.dispose()
    },
  }
}
