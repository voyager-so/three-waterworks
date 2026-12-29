import {DoubleSide, Float32BufferAttribute, Mesh, MeshBasicNodeMaterial, PlaneGeometry,
  Vector3, type Group, type Node} from 'three/webgpu'
import {modelWorldMatrix, positionGeometry, uniform, uv, vec3, wgslFn} from 'three/tsl'
import {BoatLines} from './boat-lines'
import {Batch} from './assets-geometry'
import {draftLine} from './galleon-motion'

const lineWind=wgslFn(`fn brace(p:vec3f,q:vec2f,t:f32,slam:f32)->vec3f{
  let gust=sin(t*3.7-p.z*.6)+.42*sin(t*6.1-p.y);
  let slack=q.y*sin(3.14159*q.x);
  let snap=sin(14.*q.x-8.6*t+.77*p.x+gust)*(.18+slam);
  return p+slack*vec3f(.15+.058*gust+.14*snap,-.21+.09*snap,.23+.08*gust);
}`)

const stream=wgslFn(`fn streamer(st:vec2f,clock:f32,model:mat4x4f)->vec3f{
  let t=clock+length(model[0].xyz)*2.6;
  let x=st.x;
  let y=st.y-.5;
  let phase=11.*x-14.*t+y;
  let flutter=sin(phase)+.37*sin(phase*2.1-3.*t);
  let reach=x*(5.8-.6*(1.-abs(y*2.)));
  let lift=.22*sin(t*4.1-x*4.)+.049*flutter;
  let shift=.32*flutter+.37*sin(t*3.1-x*5.);
  return vec3f(.29*reach+x*shift,y*(1.23-1.16*x)+x*lift,.96*reach-x*shift*.37);
}`)

// Running braces from the yardarms to the following mast, lifts and
// sheets. A slack line bows downwind between fixed attachment points.
export function stormRig(root:Group){
  const time=uniform(0),slam=uniform(0)
  const lines=new BoatLines(.05),knots:number[]=[],blocks=new Batch()
  function rope(a:Vector3,b:Vector3,r:number,slack=0){
    const n=slack?18:1
    for(let i=0;i<n;i++){
      lines.add(a.clone().lerp(b,i/n),a.clone().lerp(b,(i+1)/n),r,r,0x32291f)
      for(const j of [i,i,i+1,i+1])knots.push(j/n,slack)
    }
  }
  function tackle(p:Vector3){
    const a=p.clone(),b=p.clone()
    a.y-=.144
    b.y+=.104
    blocks.rod(a,b,.09,0x483321,.075)
    a.y+=.082
    b.y-=.116
    blocks.rod(a,b,.094,0x211916)
  }
  for(const [z,top,aft,yards] of [
    [9.53,21.62,-1.68,[[11,4.12],[16.8,3.46]]],
    [-1.53,24.81,-11.4,[[11.6,4.68],[18.33,3.91],[24,2.73]]],
    [-11.4,22,-17.3,[[12.1,3.89],[17.94,3.35]]],
  ] as const){
    for(const side of [-1,1]){
      const height=z>5?13.7:z< -6?15.1:15.48
      const rail=z>5?5.36:z< -6?6.63:5.42
      const beam=side*(z>5?3.52:z< -6?2.66:3.68)
      const foot=(u:number)=>new Vector3(beam,rail,z-.3-u*1.96)
      const cap=(u:number)=>new Vector3(.79*side,height,z+.02-u*.67)
      for(let i=0;i<=4;i++){
        const point=foot(i/4)
        rope(point,cap(i/4),.025)
        tackle(point)
      }
      for(let f=.44;f<height-rail;f+=.409)
        rope(foot(0).lerp(cap(0),f/(height-rail)),foot(1).lerp(cap(1),f/(height-rail)),.014)
      for(const [y,width] of yards){
        const tip=new Vector3(side*width,y,z)
        rope(tip,new Vector3(0,Math.min(top,y+5.1),z-.18),.03,.35)
        const block=z< -6?new Vector3(side*1.76,7.39,-16.8):new Vector3(0,y*.64,aft)
        rope(tip,block,.034,1)
        tackle(tip)
        if(y<13){
          rope(tip,foot(.8),.032,2.28)
          rope(tip,foot(.14),.021,1.36)
        }
      }
      rope(new Vector3(0,top,z-.2),new Vector3((z< -6?2.4:3.54)*side,z< -6?6.86:4.46,z-3.3),.041,.24)
    }
  }
  const release=lines.install(root)
  const rig=root.getObjectByName('Standing rigging and guard wires') as Mesh
  rig.geometry.setAttribute('uv',new Float32BufferAttribute(knots,2))
  const hemp=rig.material as MeshBasicNodeMaterial
  hemp.positionNode=(hemp.positionNode as Node<'vec3'>).add((lineWind(positionGeometry,uv(),time,slam) as Node<'vec3'>).sub(positionGeometry))
  const tackleMesh=new Mesh(blocks.geometry(),new MeshBasicNodeMaterial({vertexColors:true}))
  rig.position.y=tackleMesh.position.y=-draftLine
  root.add(tackleMesh)
  const cloth=new PlaneGeometry(1,1,60,6)
  const dye=new MeshBasicNodeMaterial({side:DoubleSide})
  dye.positionNode=stream(uv(),time,modelWorldMatrix) as Node<'vec3'>
  dye.colorNode=vec3(.16,.019,.014).mul(uv().x.mul(41).sub(time.mul(12)).sin().mul(.24).add(.84))
  const flags=[[30.1,-1.78,1],[25.85,-11.63,.68],[25.18,9.68,.48]].map(([y,z,scale])=>{
    const flag=new Mesh(cloth,dye)
    flag.position.set(0,y-draftLine-.46*scale,z)
    flag.scale.setScalar(scale)
    flag.frustumCulled=false
    root.add(flag)
    return flag
  })
  return {time,slam,dispose(){
    release()
    tackleMesh.removeFromParent()
    flags.forEach(f=>f.removeFromParent())
    for(const item of [tackleMesh.geometry,tackleMesh.material,cloth,dye])item.dispose()
  }}
}
