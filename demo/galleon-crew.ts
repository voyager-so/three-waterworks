import {Color,DoubleSide,Euler,InstancedMesh,Matrix4,Mesh,MeshBasicNodeMaterial,Quaternion,
  Vector3 as V,type Group,type Node} from 'three/webgpu'
import {attribute,cameraPosition,float,normalWorld,positionGeometry,positionWorld,wgslFn} from 'three/tsl'
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js'
import {Batch} from './assets-geometry'
import {draftLine} from './galleon-motion'

const v=(x=0,y=0,z=0)=>new V(x,y,z)
const up=v(0,1),one=v(1,1,1)
const ochre=0xc78332,russet=0x894626,linen=0xc2b298,slate=0x48565b
// Sole positions on the cambered deck, heading, coat, job.
const watch=[
  [-.59,5.62,-9.58,.31,ochre,'helm'],[.59,5.62,-9.58,-.31,slate,'helm'],
  [1.93,7.63,-14.2,.83,russet,'lamp'],[.79,15.5,-1.93,-1.23,linen,'top'],
  [2.73,2.98,2.28,.55,ochre,'haul'],[2.69,2.98,4.9,.57,linen,'haul'],
  [-2.86,2.98,3.34,-.58,russet,'haul'],[-2.35,4.68,10.1,-1.3,ochre,'stay'],
  [2.3,4.68,10.2,1.39,russet,'stay'],[2.66,5.12,-5.44,1.62,linen,'stay'],
  [-2.56,5.25,-6.51,-1.3,slate,'stay'],
] as const

// Revolved panels with a gathered hem, cuffs and high collar. The same
// tailored sleeve can be oriented between any two joints.
class Cloth extends Batch{
  rings(rows:number[][],color:number,n=10){
    function point([y,r,d=r,z=0]:number[],i:number){
      const a=i*2*Math.PI/n
      return v(Math.cos(a)*r,y,z+Math.sin(a)*d)
    }
    for(let i=0;i<n;i++)for(let j=1;j<rows.length;j++)
      this.quad(point(rows[j-1],i),point(rows[j],i),point(rows[j],i+1),point(rows[j-1],i+1),color)
  }
  finish(){
    const raw=this.geometry(false),g=mergeVertices(raw)
    raw.dispose()
    g.computeVertexNormals()
    return g
  }
}

const oil=wgslFn(`fn wetCloth(p:vec3f,eye:vec3f,n:vec3f,c:vec3f,sun:vec3f,key:vec3f,q:vec3f,lit:f32)->vec3f{
  let view=normalize(eye-p);
  let edge=pow(1.-abs(dot(view,n)),3.);
  let wet=pow(saturate(dot(n,normalize(view+sun))),34.);
  let light=vec3f(.41,.46,.51)*(.81+.45*n.y)+key*(.15+1.6*saturate(dot(n,sun)));
  let seam=sin(q.x*36.+q.z*11.+q.y*8.);
  let fold=sin(q.y*67.+3.5*seam+q.x*7.);
  let stress=.5+.5*cos(q.y*23.+seam);
  let weave=.76+stress*(.066*fold+.045*sin(q.y*161.-q.z*21.));
  let creases=mix(.89,weave,smoothstep(.42,.85,c.r));
  let shade=.39+.61*lit;
  return light*c*creases*shade+(.136*edge+.19*wet)*key*(.21+.79*lit);

}`)

// As in the racing helm, project a preferred elbow pole onto the plane
// perpendicular to the reach. The feet stay planted and hands stay on
// their targets as the spine responds to pitch and roll.
function hinge(a:V,b:V,pole:V,length:number){
  const axis=b.clone().sub(a),d=axis.length()*.5
  axis.normalize()
  pole.addScaledVector(axis,-pole.dot(axis)).normalize()
  return a.clone().lerp(b,.5).addScaledVector(pole,Math.sqrt(Math.max(0,length*length-d*d)))
}

export function createWatch(root:Group,sun:Node<'vec3'>,key:Node<'color'>,lit:Node<'float'>=float(1)){
  const cloth=new MeshBasicNodeMaterial({side:DoubleSide})
  cloth.colorNode=oil(positionWorld,cameraPosition,normalWorld,attribute('color','vec3'),sun,key,positionGeometry,lit) as Node<'vec3'>
  const batches:InstancedMesh[]=[]
  function batch(pattern:Cloth,count:number,name:string){
    const mesh=new InstancedMesh(pattern.finish(),cloth,count)
    mesh.name=name
    mesh.position.y=-draftLine
    mesh.frustumCulled=false
    root.add(mesh)
    batches.push(mesh)
    return mesh
  }
  const count=watch.length
  const b=new Cloth()
  b.rings([[-.1,.01],[-.11,.205,.153],[.04,.18,.14],[.11,.19,.152],[.15,.163,.135],
    [.26,.182,.149],[.39,.231,.142],[.47,.156,.11],[.49,.075,.069]],0xffffff)
  b.rings([[.42,.113,.116,-.024],[.534,.128,.112,-.032],[.51,.067,.077]],0xb9b0a7)
  b.rings([[.085,.193,.151],[.124,.185,.149]],0x48342b)
  const coats=batch(b,count,'Watch coats')
  const h=new Cloth()
  h.rings([[-.049,.046],[.04,.061,.068,.024],[.082,.085,.096,.009],[.16,.091,.101],[.211,.041]],0xbe805b)
  h.rod(v(0,.104,.092),v(0,.082,.118),.012,0xac674e,.016,6)
  h.rings([[.048,.07,.068,-.053],[.128,.098,.105,-.012],[.182,.095,.103],[.226,.067,.077],[.242,.001]],0x36231d)
  for(const s of [-1,1]){
    h.rod(v(.021*s,.114,.102),v(.072*s,.119,.061),.008,0x392920)
    h.rod(v(.081*s,.142),v(.068*s,.024,-.073),.022,0x44291e,.009)
  }
  for(let i=-3;i<=3;i++){
    const x=.023*i,z=-.096+.0032*i*i
    h.rod(v(x,.155,z),v(x+.005,.017+.009*Math.sin(i*8),z-.015),.019,0x302019,.006,6)
  }
  const heads=batch(h,count,'Watch heads')
  const cap=new Cloth()
  cap.rings([[.127,.1,.116],[.158,.104,.116],[.171,.096,.108],[.224,.088,.093,-.018],[.265,.024,.033,-.032],[.265,.001]],0x443832)
  const caps=batch(cap,5,'Wool caps')
  const sleeve=new Cloth()
  sleeve.rings([[-.1,.025],[0,.09],[.18,.095],[.39,.079],[.44,.091],[.58,.077],[.66,.087],[.94,.061],[1.09,.051],[1.1,.001]],0xffffff,8)
  const limbs=batch(sleeve,8*count,'Trouser legs and sleeves')
  const boot=new Cloth()
  boot.rings([[-.097,.071,.159,.049],[-.046,.072,.157,.05],[.018,.063,.089],[.119,.078,.081]],0x2c221e,8)
  const boots=batch(boot,2*count,'Sea boots')
  const hand=new Cloth()
  hand.rings([[-.078,.002],[-.055,.041],[.018,.053],[.059,.036],[.069,.001]],0xa46b48,8)
  const hands=batch(hand,2*count,'Grips')
  const rope=new Cloth()
  rope.rod(v(),up,.021,0x584531,.021,6)
  const leads=batch(rope,8*3,'Brace falls and hand ropes')
  const timber=new Cloth(),wood=0x75442a
  const rim=(a:number,r:number)=>v(r*Math.cos(a),r*Math.sin(a))
  for(let i=0;i<32;i++){
    const a=i*Math.PI/16
    timber.rod(rim(a,.63),rim(a+Math.PI/16,.63),.046,wood)
    if(i%4===0)timber.rod(v(),rim(a,.784),.035,wood)
  }
  timber.rod(v(0,0,-.1),v(0,0,.16),.12,0x9c7439)
  const wheel=batch(timber,1,'Helm wheel')
  const hub=v(0,6.6,-9.09)
  const support=new Cloth()
  support.rod(v(0,5.54,-8.94),v(0,6.78,-8.94),.12,wood)
  batch(support,1,'Helm post').setMatrixAt(0,new Matrix4())
  const lamp=new Cloth()
  lamp.rings([[-.35,.1],[-.31,.116],[-.288,.08],[-.132,.071],[-.09,.042]],0x523315)
  for(const s of [-1,1])lamp.rod(v(),v(.093*s,-.14),.009,wood)
  for(let j=0;j<4;j++){
    const x=.094*Math.cos(j*Math.PI/2),z=.094*Math.sin(j*Math.PI/2)
    lamp.rod(v(x,-.29,z),v(x,-.13,z),.008,wood)
  }
  const cage=batch(lamp,1,'Hand lantern')
  const glass=new Cloth()
  glass.rings([[-.278,.094],[-.14,.101]],0xffffff)
  const flame=new Mesh(glass.finish(),new MeshBasicNodeMaterial({color:new Color(5,1.47,.21)}))
  flame.material.side=DoubleSide
  root.add(flame)
  const matrix=new Matrix4(),rot=new Quaternion(),axis=v(),scale=v(),tint=new Color()
  function link(mesh:InstancedMesh,i:number,a:V,b:V,width=1){
    axis.subVectors(b,a)
    scale.set(width,axis.length(),width)
    mesh.setMatrixAt(i,matrix.compose(a,rot.setFromUnitVectors(up,axis.normalize()),scale))
  }
  watch.forEach(([, , , ,coat],i)=>{
    coats.setColorAt(i,tint.set(coat))
    for(let j=0;j<8;j++)limbs.setColorAt(8*i+j,tint.set(j%4<2?0x373333:coat))
  })
  function pose(t:number,impact:number){
    const heel=root.rotation.z,pitch=root.rotation.x
    const turn=-.85*heel+.19*Math.sin(1.7*t)
    wheel.setMatrixAt(0,matrix.compose(hub,rot.setFromAxisAngle(v(0,0,1),turn),one))
    let lead=0
    watch.forEach(([x,y,z,yaw,,job],i)=>{
      const origin=v(x,y,z),heading=new Quaternion().setFromAxisAngle(up,yaw)
      const at=(a:number,b:number,c:number)=>v(a,b,c).applyQuaternion(heading).add(origin)
      const phase=i*4.63,work=Math.sin(2.32*t+phase),haul=job==='haul'
      const duck=impact*(z>0?1:.45)
      const body=at(0,.889-.134*duck-.052*Math.abs(heel),haul?-.091*work:0)
      const tilt=.16+.43*duck+.045*work-(haul?.29*work:0)
      const back=new Quaternion().setFromEuler(new Euler(-.49*pitch,0,-.68*heel))
        .multiply(heading).multiply(new Quaternion().setFromAxisAngle(v(1),tilt))
      coats.setMatrixAt(i,matrix.compose(body,back,one))
      const joint=(a:number,b:number,c:number)=>v(a,b,c).applyQuaternion(back).add(body)
      const look=new Quaternion().setFromEuler(new Euler(-.12+.19*duck,.42*Math.sin(t*.83+phase),-.08*work))
      heads.setMatrixAt(i,matrix.compose(joint(0,.492,.034),look.premultiply(back),one))
      if(i%2)caps.setMatrixAt((i-1)/2,matrix)
      let last:V|undefined
      for(let j=0;j<2;j++){
        const s=2*j-1,k=8*i+j*4
        const ankle=at(.202*s,.096,.15*s),hip=at(.088*s,body.y-y,haul?-.091*work:0)
        const knee=hinge(hip,ankle,v(.16*s,0,1).applyQuaternion(heading),.44)
        boots.setMatrixAt(i*2+j,matrix.compose(ankle,heading,one))
        link(limbs,k,hip,knee,1.21)
        link(limbs,k+1,knee,ankle,1.04)
        const shoulder=joint(.185*s,.392,0)
        let grip=at(.036*s,1.24+.163*s,.45-.09*s)
        if(job==='helm')grip=rim((x<0?Math.PI:0)+s*.35+turn,.63).add(hub)
        if(haul)grip=at(.027*s,1.22+.112*s-.119*work,.46+.089*s-.118*work)
        if(job==='lamp'){
          grip=at(.244*s,1.04+.24*s-.14*duck,.32)
          if(j){
            cage.setMatrixAt(0,matrix.compose(grip,rot.setFromEuler(new Euler(-pitch,0,-heel+.18*work)),one))
            flame.position.copy(grip).addScaledVector(up,-draftLine)
            flame.quaternion.copy(rot)
          }
        }else if(job!=='helm'){
          const anchor=job==='top'?v(.12,17.4,-1.49):v(0,z>0?13.68:15.45,z>0?9.56:-1.55)
          if(!last)link(leads,lead++,at(0,.03,.59),grip)
          else{
            link(leads,lead++,last,grip)
            link(leads,lead++,grip,anchor)
          }
          last=grip
        }
        const elbow=hinge(shoulder,grip,v(.57*s,-1,-.48).applyQuaternion(heading),.326)
        link(limbs,k+2,shoulder,elbow)
        link(limbs,k+3,elbow,grip,.85)
        hands.setMatrixAt(i*2+j,matrix.compose(grip,heading,one))
      }
    })
    for(const mesh of batches)mesh.instanceMatrix.needsUpdate=true
  }
  pose(0,0)
  return {pose,dispose(){
    for(const mesh of batches){mesh.removeFromParent();mesh.geometry.dispose();mesh.dispose()}
    flame.removeFromParent();flame.geometry.dispose();flame.material.dispose();cloth.dispose()
  }}
}
