import {
  BufferAttribute,BufferGeometry,CylinderGeometry,DoubleSide,DynamicDrawUsage,Group,
  Mesh,MeshBasicMaterial,MeshBasicNodeMaterial,Vector3 as V,type Node,type Scene,
} from 'three/webgpu'
import {attribute,cameraPosition,normalWorld,positionGeometry,positionWorld,uv,wgslFn} from 'three/tsl'
import {boomGeometry,gooseneck,sloopYard} from './sloop-yard'
export {sloopHull} from './sloop-hull'

const enamel=wgslFn(`
fn enamel(p:vec3f,eye:vec3f,n0:vec3f,base:vec3f,kind:f32,q:vec3f)->vec3f {
  let l=normalize(vec3f(-.45,.65,-.6));
  let v=normalize(eye-p);
  let geom=cross(dpdy(p),dpdx(p));
  let face=geom*inverseSqrt(max(1e-22,dot(geom,geom)));
  let ns=select(face,n0,kind>.5 && kind<1.5);
  let n=ns*select(-1.,1.,dot(ns,v)>0.);
  let r=reflect(-v,n);
  let gloss=pow(1.-saturate(dot(v,n)),4.);
  let sky=mix(vec3f(.038,.19,.24),vec3f(.34,.66,1.1),smoothstep(-.22,.18,r.y));
  let glint=pow(saturate(dot(l,r)),120.);
  let grain=sin(531.*q.x+2.*sin(37.*q.x+2.*q.z)+sin(q.z*5.));
  let wood=select(1.,.93+.072*grain*(1.-smoothstep(.003,.016,fwidth(q.x))),kind>1.5);
  let h=smoothstep(-.08,.53,p.y);
  let bounce=vec3f(.05,.25,.31)*(1.-h)*saturate(.8-n.y);
  let diff=vec3f(.23,.32,.44)+vec3f(1.28,1.11,.89)*max(0.,dot(n,l))+bounce;
  let coat=select(.018,.11,kind>.5 && kind<1.5);
  let paint=base*wood*diff+sky*(coat+.29*gloss)+glint*(32.*coat);
  let pane=base*.59+sky*(.25+.67*gloss)+glint*10.;
  return select(paint,pane,kind>3.);
}`)

const sailcloth=wgslFn(`
fn sailcloth(p:vec3f,eye:vec3f,n:vec3f,st:vec2f)->vec3f {
  let v=normalize(eye-p);
  let l=normalize(vec3f(-.45,.65,-.6));
  let t=st.y;
  let u=st.x;
  let chord=3.28-3.*t;
  let row=9.*t+.27*u*t-.13*u;
  let side=min(u,1.-u)*chord;
  let end=7.49*min(t,1.-t);
  let edge=min(side,end);
  let seam=abs(fract(row+.5)-.5);
  let a=max(.001,fwidth(row)*.54);
  let b=max(.001,fwidth(edge)*.54);
  let c=max(.001,fwidth(side)*.54);
  let taped=1.-smoothstep(.034-b,.034+b,edge);
  let joinMask=(1.-smoothstep(.011-a,.011+a,seam))*min(1.,.027/a);
  let batten=(1.-smoothstep(.025-a,.025+a,seam))*smoothstep(.37,.42,u)*smoothstep(.3,.4,t)*min(1.,.062/a);
  let tack=min(length(vec2f(side,t*6.)),(1.-t)*4.8);
  let reinforcement=1.-smoothstep(.32,.34,tack);
  let ripple=cos(41.*row+u*5.)*.014*exp(-6.*seam)*(1.-smoothstep(.02,.10,a));
  let sun=dot(n,l);
  let backlit=select(.0,1.,sun*dot(n,v)<0.);
  let base=vec3f(.40,.51,.63)+vec3f(1.16,1.02,.86)*(.34+.64*abs(sun));
  let stripe=smoothstep(.838,.844,t-.028*u)-smoothstep(.865,.871,t-.028*u);
  let binding=1.-smoothstep(.013-c,.013+c,side);
  let tint=mix(vec3f(1.,.949,.802),vec3f(.96,.065,.022),stripe);
  let fabric=mix(tint,vec3f(.036,.091,.135),max(.92*binding,taped*.68));
  let coverage=.29*joinMask+.19*batten+.17*reinforcement+.08*taped;
  return fabric*base*(1.+ripple-coverage*(.74+.43*backlit));
}`)

// Geometrically cambered cloth. Sheet anchors and rendered clews read the
// same vertex, even while tacking. The luff stays fixed as the leech twists.
function sail(jib:boolean){
  const cols=25,rows=42
  const geo=new BufferGeometry(),ids:number[]=[]
  const pos=new BufferAttribute(new Float32Array(3*cols*rows),3).setUsage(DynamicDrawUsage)
  const st=new BufferAttribute(new Float32Array(2*cols*rows),2)
  for(let j=0,i=0;j<rows;j++)for(let k=0;k<cols;k++,i++){
    st.setXY(i,k/(cols-1),j/(rows-1))
    if(k&&j)ids.push(i-cols-1,i-cols,i,i-cols-1,i,i-1)
  }
  geo.setIndex(ids)
  geo.setAttribute('position',pos)
  geo.setAttribute('uv',st)
  const clew=new V()
  function set(angle:number,fill:number){
    const pressure=(angle<0?-1:1)*fill
    for(let j=0,i=0;j<rows;j++){
      const t=j/(rows-1)
      const az=angle*(jib?.72:1)*(1+.14*t*fill)
      const s=Math.sin(az),c=Math.cos(az)
      const chord=jib?2.38-2.335*t:3.2-3.03*t+.70*t*(1-t)
      const z=jib?3.24-2.564*t:gooseneck.z
      const draft=chord*pressure*(jib?.13:.104)*(.28+.72*Math.sin(Math.PI*t)**.46)
      for(let k=0;k<cols;k++,i++){
        const u=k/(cols-1),aft=u*chord+(jib?0:.088)
        const camber=draft*4*u*(1-u)*(1.17-.34*u)
        const y=jib?.9+7.46*t+.44*u*(1-t):1.727+7.49*t+.04*u
        pos.setXYZ(i,aft*s+camber*c,y,z-aft*c+camber*s)
      }
    }
    clew.fromBufferAttribute(pos,cols-1)
    pos.needsUpdate=true
    geo.computeVertexNormals()
    geo.computeBoundingSphere()
  }
  return {geo,set,clew}
}

export function createSloop(scene:Scene){
  const root=new Group()
  const paint=new MeshBasicNodeMaterial({side:DoubleSide})
  paint.colorNode=enamel(positionWorld,cameraPosition,normalWorld,attribute('color','vec3'),
    attribute('finish','float'),positionGeometry) as Node<'vec3'>
  const canvas=new MeshBasicNodeMaterial({side:DoubleSide})
  canvas.colorNode=sailcloth(positionWorld,cameraPosition,normalWorld,uv()) as Node<'vec3'>
  const main=sail(false),jib=sail(true)
  const yard=new Mesh(sloopYard(),paint),boom=new Mesh(boomGeometry(),paint)
  const mainsail=new Mesh(main.geo,canvas),headsail=new Mesh(jib.geo,canvas)
  yard.name='Sloop';boom.name='Boom';mainsail.name='Mainsail';headsail.name='Jib'
  boom.position.copy(gooseneck)
  root.add(yard,boom,mainsail,headsail)
  const rope=new CylinderGeometry(.007,.007,1,6)
  const cord=new MeshBasicMaterial({color:0x59656c})
  const up=new V(0,1,0),axis=new V()
  function line(){
    const mesh=new Mesh(rope,cord)
    root.add(mesh)
    return (a:V,b:V)=>{
      axis.subVectors(b,a)
      mesh.scale.y=axis.length()
      mesh.position.copy(a).lerp(b,.5)
      mesh.quaternion.setFromUnitVectors(up,axis.normalize())
    }
  }
  const fall=line(),returning=line(),vang=line(),sheet=line()
  const a=new V(),b=new V()
  let previous=NaN,billow=NaN
  function trim(angle:number,fill:number){
    if(!Number.isFinite(angle)||!Number.isFinite(fill))throw RangeError('Invalid sloop trim')
    fill=Math.min(1,Math.max(0,fill))
    if(angle===previous&&billow===fill)return
    previous=angle;billow=fill
    boom.rotation.y=-angle
    main.set(angle,fill);jib.set(angle,fill)
    const s=Math.sin(angle),c=Math.cos(angle)
    a.set(2.77*s,1.48,.63-2.77*c)
    fall(a,b.set(-.036,.713,-2.691))
    returning(a,b.set(.036,.713,-2.691))
    vang(a.set(.672*s,1.565,.63-.672*c),b.set(0,1.12,.60))
    sheet(jib.clew,b.set(angle<0?-.877:.877,.756,-.9))
  }
  trim(.31,.85)
  scene.add(root)
  let closed=false
  function dispose(){
    if(closed)return
    closed=true
    root.removeFromParent()
    for(const item of [rope,cord,main.geo,jib.geo,paint,canvas,yard.geometry,boom.geometry])item.dispose()
  }
  return {root,paint,trim,dispose,main:main.geo,jib:jib.geo,footCount:25}
}
