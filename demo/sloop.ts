import {BoatLines} from './boat-lines'
import {gelcoat,grain} from './vessel-paint'
import {
  BufferAttribute,BufferGeometry,CylinderGeometry,DoubleSide,DynamicDrawUsage,Group,
  Mesh,MeshBasicMaterial,MeshBasicNodeMaterial,Vector3 as V,type Node,type Scene,
} from 'three/webgpu'
import {attribute,cameraPosition,normalWorld,positionGeometry,positionWorld,uniform,uv,wgsl,wgslFn} from 'three/tsl'
import {boomGeometry,gooseneck,sloopYard} from './sloop-yard'
export {sloopHull} from './sloop-hull'

const enamel=wgslFn(`
fn enamel(p:vec3f,eye:vec3f,n0:vec3f,base:vec3f,kind:f32,q:vec3f,t:f32)->vec3f {
  let l=normalize(vec3f(-.6,.42,-.48));
  let v=normalize(eye-p);
  let geom=cross(dpdy(p),dpdx(p));
  let face=geom*inverseSqrt(max(1e-22,dot(geom,geom)));
  let steel=abs(kind-3.)<.1;
  let timber=abs(kind-2.)<.1;
  let glass=kind>3.5;
  let ns=select(face,n0,steel||abs(kind-1.)<.1);
  let n=ns*select(-1.,1.,dot(ns,v)>0.);
  let r=reflect(-v,n);
  let gloss=pow(1.-saturate(dot(v,n)),5.);
  let grain=sin(534.*q.x+2.*sin(37.*q.x+2.*q.z)+sin(q.z*5.));
  let wood=select(1.,.92+.12*grain*(1.-smoothstep(.003,.016,fwidth(q.x))),timber);
  let h=smoothstep(-.08,.53,p.y);
  let bounce=vec3f(.08,.34,.38)*(1.-h)*saturate(.8-n.y);
  let diff=vec3f(.25,.32,.41)+vec3f(1.38,1.17,.91)*max(0.,dot(n,l))+bounce;
  let crisp=1.-smoothstep(.018,.087,length(fwidth(r)));
  let ripples=crisp*(.017*sin(29.*r.x+76.*r.z+q.z*21.)+.029*cos(13.*r.x-53.*r.z));
  let sky=mix(vec3f(.97,1.26,1.48),vec3f(.165,.44,.89),smoothstep(.01,.76,r.y));
  let sea=mix(vec3f(.006,.045,.054),vec3f(.086,.32,.37),smoothstep(-.9,.23,r.y+ripples*4.));
  let horizon=r.y+ripples;
  let env=mix(sea,sky,smoothstep(-.07,.009,horizon));
  let glint=pow(saturate(dot(l,r)),152.);
  let grit=(chalk((q.xz+q.y*.7)*185.)-.5)*(1.-smoothstep(.003,.014,fwidth(q.z)));
  let nonSkid=select(1.,.87+.25*grit,kind<.5&&n.y>.8);
  let cockpit=(1.-smoothstep(.53,.81,abs(q.x)))*smoothstep(-3.25,-3.,q.z)*(1.-smoothstep(-.59,-.43,q.z));
  let occlusion=1.-.68*cockpit*(1.-smoothstep(.19,.73,q.y));
  let coat=select(.034,.074+.032*grit,abs(kind-1.)<.1);
  let color=base*wood*diff*nonSkid;
  let paint=mix(color,env,coat+.68*gloss)+glint*(27.*coat);
  let pane=base*.36+env*(.12+.62*gloss)+glint*10.+.047*exp(-abs(horizon)*23.);
  let chrome=env*(.63+.31*gloss)+vec3f(.94,.91,.79)*(13.*glint+.41*exp(-abs(r.y)*24.));
  let shell=topsides(paint,q,p,n,v,t,mix(q.y,p.y,.61),.59,sky,sea);
  return occlusion*select(select(select(paint,shell,abs(kind-1.)<.1),pane,glass),chrome,steel);
}`,[grain,gelcoat])

// Cross-cut cloth is measured in metres, not in the narrowing UV square.
// A second layer both resists the load at a cringle and transmits less sun.
const textile=wgsl(`
fn tape(d:f32,r:f32,aa:f32)->f32{
  return (1.-smoothstep(r-aa,r+aa,abs(d)))*min(1.,1.4*r/aa);
}
fn tension(uv:vec2f)->f32{
  let a=atan2(uv.y+.03,uv.x+.03);
  let d=length(uv);
  return exp(-1.58*d)*(.008*sin(a*31.+3.*d)+.004*cos(a*53.-d*6.))*smoothstep(.05,.4,d);
}`)
const sailcloth=wgslFn(`
fn sailcloth(p:vec3f,eye:vec3f,n:vec3f,st:vec2f,jib:f32)->vec3f {
  let v=normalize(eye-p);
  let l=normalize(vec3f(-.6,.42,-.48));
  let t=st.y;
  let u=st.x;
  let chord=mix(3.2-3.03*t+.70*t*(1.-t),2.38-2.335*t,jib);
  let x=u*chord;
  let y=t*7.49;
  let aft=chord-x;
  let a=vec2f(x,y);
  let b=vec2f(aft,y);
  let aa=max(.0005,.52*max(length(dpdx(p)),length(dpdy(p))));
  let edge=min(min(x,aft),min(y,7.49-y));
  let row=(y+(.20-.023*y)*aft)/.715;
  let d=(fract(row+.5)-.5)*.715;
  let hem=tape(edge,.047,aa);
  let joinMask=tape(d,.018,aa);
  let thread=tape(abs(d)-.015,.0028,aa)*(.79+.21*sin(x*620.)*(1.-smoothstep(.002,.006,aa)));
  let pocket=(1.-jib)*smoothstep(1.6,1.7,row)*(1.-smoothstep(.73,.78,aft));
  let batten=pocket*tape(d,.033,aa);
  let padDistance=min(min(length(a),length(b)),(7.49-y)*1.2);
  let plies=tape(padDistance,.54,aa)+tape(padDistance,.39,aa)+tape(padDistance,.25,aa);
  let corner=tape(padDistance,.126,aa);
  // Stagger reef points along the first two panels. The eyelets have
  // reinforcement discs and a rolled brass lip around the bore.
  let station=vec2f((fract(u*5.+.5)-.5)*chord,d);
  let ring=length(station);
  let reef=(1.-jib)*smoothstep(.55,.72,row)*(1.-smoothstep(2.2,2.5,row));
  let cringle=min(padDistance,ring+1.-reef);
  let disc=tape(cringle,.073,aa);
  let grommet=tape(cringle,.024,aa);
  let hole=tape(cringle,.014,aa);
  let bolt=tape(edge,.009,aa);
  let stitch=tape(edge-.039,.0028,aa);
  let warp=sin(6.*x+row*4.)*.7+sin(12.*y-x)*.18;
  let seam=.0026*exp(-abs(d)*23.)+.0013*sin(82.*d+warp)*exp(-abs(d)*15.);
  let fold=tension(a)+tension(b)+seam+.004*sin(52.*x+warp)*exp(-x*4.)
      +.0018*sin(72.*y+warp)*exp(-aft*4.)+.004*sin(row*5.9+warp);
  let face=n*sign(dot(n,v));
  let r1=cross(dpdy(p),face);
  let r2=cross(face,dpdx(p));
  let det=dot(dpdx(p),r1);
  let gradient=(dpdx(fold)*r1+dpdy(fold)*r2)*sign(det)/max(abs(det),1.e-9);
  let normal=normalize(face-clamp(gradient,vec3f(-.43),vec3f(.43)));
  let sun=dot(normal,l);
  let layer=.24*joinMask+.32*batten+.21*plies+.31*corner+.43*hem+.44*disc;
  let base=vec3f(.205,.28,.395)*(.92+.20*normal.y);
  let front=max(0.,sun)*vec3f(1.26,1.12,.92);
  let through=max(0.,-sun)*vec3f(1.54,1.17,.74)*exp(-1.21*layer);
  let forward=pow(saturate(dot(-l,v)),6.)*.59*exp(-layer);
  let stripe=smoothstep(.838,.84,t-.028*u)-smoothstep(.865,.867,t-.028*u);
  let binding=max(bolt,.21*hem+.53*batten);
  let tint=mix(vec3f(.95,.90,.774),vec3f(.81,.057,.016),stripe);
  let fabric=mix(tint,vec3f(.023,.046,.076),binding);
  let grain=sin(x*940.)*cos(y*940.)*(1.-smoothstep(.001,.0035,aa));
  let tooth=.97+.069*grain+.029*sin(27.*row+warp)*exp(-abs(d)*12.);
  let albedo=tooth*exp(-.56*layer)*(1.-.45*(thread+stitch));
  let diffuse=(base+front+through+vec3f(1.,.86,.71)*forward)*fabric*albedo;
  return mix(mix(diffuse,vec3f(.51,.328,.113),grommet),vec3f(.016,.023,.03),hole);
}`,[textile])
// Geometrically cambered cloth. Sheet anchors and rendered clews read the
// same vertex, even while tacking. The luff stays fixed as the leech twists.
const cols=45,rows=89
function sail(jib:boolean){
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
  geo.setAttribute('headsail',new BufferAttribute(new Float32Array(cols*rows).fill(+jib),1))
  const clew=new V()
  function set(angle:number,fill:number,time:number){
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
        const foot=4*u*(1-u)
        const panel=Math.sin(65*t+1.6*(1-u))
        const breath=Math.sin(time*2.73-3*u-4*t)+.37*Math.sin(time*5.8-6*t)
        const camber=draft*foot*(1.25-.5*u+.036*breath+.024*panel)
          +pressure*.016*u**6*Math.sin(32*t-7*time)*Math.sin(Math.PI*t)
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

// Narrow ribbons stream off the leech. Each root is an actual cloth
// vertex, so its shadow and attachment survive a change of tack.
function yarns(main:BufferGeometry,jib:BufferGeometry){
  const points=[[main,9],[main,36],[main,61],[jib,7],[jib,30],[jib,53]] as const
  const geo=new BufferGeometry(),indices:number[]=[]
  const pos=new BufferAttribute(new Float32Array(points.length*22*3),3).setUsage(DynamicDrawUsage)
  for(let i=0;i<pos.count;i+=2)if(i%22)indices.push(i-2,i-1,i,i,i-1,i+1)
  geo.setIndex(indices)
  geo.setAttribute('position',pos)
  const red=new MeshBasicMaterial({color:0xca2816,side:DoubleSide})
  const mesh=new Mesh(geo,red)
  const root=new V()
  function update(angle:number,fill:number,t:number){
    let k=0
    for(const [cloth,j] of points){
      const az=angle*(cloth===main?1:.72)
      root.fromBufferAttribute(cloth.attributes.position,(j+1)*cols-1)
      for(let i=0;i<=10;i++){
        const u=i*.1,phase=18*t-j*4-8*u
        const flap=.019*u*Math.sin(phase)
        const aft=(.12+.19*fill)*u
        const x=root.x+aft*Math.sin(az)+flap*Math.cos(az)
        const y=root.y+u*(.031*Math.cos(phase*.78)-.19*(1.-fill))
        const z=root.z-aft*Math.cos(az)+flap*Math.sin(az)
        pos.setXYZ(k++,x,y-.009,z)
        pos.setXYZ(k++,x,y+.009,z)
      }
    }
    pos.needsUpdate=true
    geo.computeBoundingSphere()
  }
  return {mesh,update,dispose(){geo.dispose();red.dispose()}}
}

export function createSloop(scene:Scene,high=false){
  const root=new Group(),clock=uniform(0)
  const paint=new MeshBasicNodeMaterial({side:DoubleSide})
  paint.colorNode=enamel(positionWorld,cameraPosition,normalWorld,attribute('color','vec3'),
    attribute('finish','float'),positionGeometry,clock) as Node<'vec3'>
  const canvas=new MeshBasicNodeMaterial({side:DoubleSide})
  canvas.colorNode=sailcloth(positionWorld,cameraPosition,normalWorld,uv(),attribute('headsail','float')) as Node<'vec3'>
  const main=sail(false),jib=sail(true)
  const wires=high?new BoatLines(.009):undefined
  const yard=new Mesh(sloopYard(wires),paint),boom=new Mesh(boomGeometry(),paint)
  const mainsail=new Mesh(main.geo,canvas),headsail=new Mesh(jib.geo,canvas)
  yard.name='Sloop';boom.name='Boom';mainsail.name='Mainsail';headsail.name='Jib'
  boom.position.copy(gooseneck)
  const tells=yarns(main.geo,jib.geo)
  root.add(yard,boom,mainsail,headsail,tells.mesh)
  const release=wires?.install(root)
  const rope=new CylinderGeometry(.008,.008,1,12)
  const cord=new MeshBasicNodeMaterial()
  const strands=wgslFn(`fn braid(st:vec2f,n:vec3f)->vec3f{
    let phase=st.x*3.+st.y*87.;
    let strand=cos(6.283*phase)*(1.-smoothstep(.19,.72,fwidth(phase)));
    let fleck=smoothstep(.48,.52,sin(phase*1.04))*(1.-smoothstep(.32,1.6,fwidth(phase)));
    let color=mix(vec3f(.69,.61,.49),vec3f(.13,.185,.19),fleck);
    return color*(.61+.28*strand+.32*n.y);
  }`)
  cord.colorNode=strands(uv(),normalWorld) as Node<'vec3'>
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
  const fall=line(),returning=line(),vang=line()
  const sheets=[-1,1].map(side=>({side,lead:line(),tail:line()}))
  const a=new V(),b=new V()
  let previous=NaN,billow=NaN,phase=NaN
  function trim(angle:number,fill:number,time=0){
    if(!Number.isFinite(angle)||!Number.isFinite(fill)||!Number.isFinite(time))throw RangeError('Invalid sloop trim')
    fill=Math.min(1,Math.max(0,fill))
    if(angle===previous&&billow===fill&&phase===time)return
    previous=angle;billow=fill;phase=time;clock.value=time
    boom.rotation.y=-angle
    main.set(angle,fill,time);jib.set(angle,fill,time)
    tells.update(angle,fill,time)
    const s=Math.sin(angle),c=Math.cos(angle)
    a.set(2.77*s,1.48,.63-2.77*c)
    fall(a,b.set(-.036,.713,-2.691))
    returning(a,b.set(.036,.713,-2.691))
    vang(a.set(.672*s,1.565,.63-.672*c),b.set(0,1.12,.60))
    // Keep both sheets rove. As the clew crosses the foredeck the lazy
    // sheet passes forward of the mast and the working side pulls taut.
    for(const {side,lead,tail} of sheets){
      b.set(.877*side+.079,.685,-.9)
      const slack=Math.min(1,Math.max(0,.5-1.65*angle*side))
      a.copy(jib.clew).lerp(b,.35)
      a.x+=(.76*side-a.x)*slack
      a.y-=.17*slack
      a.z+=(.95-a.z)*slack
      lead(jib.clew,a)
      tail(a,b)
    }
  }
  trim(.31,.85)
  scene.add(root)
  let closed=false
  function dispose(){
    if(closed)return
    closed=true
    root.removeFromParent()
    release?.()
    tells.dispose()
    for(const item of [rope,cord,main.geo,jib.geo,paint,canvas,yard.geometry,boom.geometry])item.dispose()
  }
  return {root,paint,trim,dispose,telltales:tells.mesh.geometry,main:main.geo,jib:jib.geo,footCount:cols}
}
