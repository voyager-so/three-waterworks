import {
  BoxGeometry, Color, CylinderGeometry, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial,
  Vector3 as V, type Object3D, type Scene,
} from 'three/webgpu'
import {clearanceMap} from './assets-camera'
import {Batch,type Tint} from './assets-geometry'
import {portHalos,portMaterial} from './port-light'

const pt=(x:number,y:number,z:number)=>new V(x,y,z)
const {sin,cos,PI}=Math
const iron=0x323036,rope=0xc29a60,salt=0xd4c8af,tar=0x433631,oxide=0x92382b
const bulb=new Color(15,6.6,1.75)
const timbers=[0x97674a,0xb58156,0xaa7d62,0x977258,0x815f4c,0x927055]
const plaster=[0xccbea1,0xa45943,0xc08b54,0x8a9a93,0xe2ccab,0xa7a196]

/** Detached collision proxies are only for bakeWaterline. One closed prism
 * per pile or masonry footing. Keep spans open for waves underneath. */
export function createPortAssets(scene:Scene){
  const b=new Batch(74000)
  const decks:number[][]=[]
  const posts:Matrix4[]=[],walls:Matrix4[]=[]
  const lights:V[]=[],beacons:V[]=[]
  let state=42481
  const rnd=()=> (state=Math.imul(state,1664525)+1013904223>>>0)/4294967296
  const pick=(list:number[])=>list[Math.floor(rnd()*list.length)]
  function footing(x:number,z:number,w:number,d:number){
    walls.push(new Matrix4().makeScale(w,4,d).setPosition(x,0,z))
  }

  function block(x:number,y:number,z:number,w:number,h:number,d:number,c:Tint,open=false){
    const v=(i:number,j:number,k:number)=>pt(x+w*i/2,y+h*j/2,z+d*k/2)
    for(const s of [-1,1]){
      b.quad(v(s,-1,-1),v(s,1,-1),v(s,1,1),v(s,-1,1),c)
      if(!open||s<0)b.quad(v(-1,s,-1),v(-1,s,1),v(1,s,1),v(1,s,-1),c)
      b.quad(v(-1,-1,s),v(1,-1,s),v(1,1,s),v(-1,1,s),c)
    }
  }
  function post(x:number,z:number,a:number,h:number,r:number,c:Tint,end=r,n=8){
    b.rod(pt(x,a,z),pt(x,h,z),r,c,end,n)
  }
  function line(a:V,c:V,sag:number,r:number,tint:Tint=rope){
    let p=a
    for(let i=1;i<=12;i++){
      const t=i/12,q=a.clone().lerp(c,t)
      q.y-=4*sag*t*(1-t)
      b.rod(p,q,r,tint,r,4)
      p=q
    }
  }
  function lantern(x:number,z:number,deck:number,dir:number){
    const h=deck+2.48
    post(x,z,deck,h,.064,iron,.047)
    post(x,z,deck,deck+.21,.118,iron)
    const p=pt(x+dir*.53,h-.24,z)
    b.rod(pt(x,h,z),pt(p.x,h,z),.04,iron)
    b.rod(pt(x,h-.42,z),pt(x+dir*.38,h,z),.027,iron)
    post(p.x,z,h-.12,h+.02,.039,iron)
    post(p.x,z,h-.16,h-.05,.224,0x434048,.087,12)
    post(p.x,z,h-.344,h-.157,.096,bulb,.131,10)
    post(p.x,z,h-.38,h-.344,.10,iron)
    lights.push(p)
  }
  function pile(x:number,z:number,deck:number){
    const h=deck+.14+rnd()*.52,r=.176+rnd()*.069
    const top=pt(x+(rnd()-.5)*.113,h,z+(rnd()-.5)*.104)
    b.rod(pt(x,-2.5,z),top,r*1.16,pick(timbers),r,11)
    const at=(dy:number)=>top.clone().add(pt(0,dy,0))
    b.rod(at(-.11),top,r*1.059,iron,r*1.059,11)
    b.rod(top,at(.014),r*.93,0xa98864,r*.93,11)
    b.rod(at(-.156),at(-.114),r*1.022,salt,r*1.022,11)
    if(h>deck+.36){
      for(let i=0;i<3;i++)b.rod(at(-.19-.039*i),at(-.154-.039*i),r+.027,rope,r+.027,11)
    }
    const center=top.clone().lerp(pt(x,-2.5,z),h/(h+2.5))
    posts.push(new Matrix4().makeScale(r*1.09,4,r*1.09).setPosition(center))
  }
  function cleat(x:number,z:number,y:number){
    block(x,y+.027,z,.41,.054,.24,iron)
    for(const s of [-1,1]){
      post(x+s*.092,z,y,y+.16,.056,iron)
      b.rod(pt(x,y+.16,z),pt(x+s*.25,y+.2,z),.06,iron,.037)
    }
  }
  function bollard(x:number,z:number,y:number){
    post(x,z,y,y+.075,.136,iron,.136,12)
    post(x,z,y+.075,y+.245,.073,iron,.092,12)
    post(x,z,y+.245,y+.306,.119,0xd7943c,.119,12)
    post(x,z,y+.306,y+.326,.115,iron,.1,12)
  }
  function fender(x:number,z:number,y:number){
    const r=.288
    const at=(a:number)=>pt(x+r*cos(a),y+r*sin(a),z)
    for(let k=0;k<14;k++)b.rod(at(k*PI/7),at((k+1)*PI/7),.094,0x2e3034,.094,6)
    for(const s of [-1,1])b.rod(at(PI*.5+.76*s),pt(x-.3*s,y+.56,z-.38),.019,rope)
  }
  function coil(x:number,y:number,z:number){
    let p=pt(x+.12,y,z)
    for(let i=1;i<=126;i++){
      const a=i*2*PI/18,r=.12+.00169*i
      const q=pt(x+r*cos(a)*1.18,y+.007*sin(a*2),z+.87*r*sin(a))
      b.rod(p,q,.021,rope,.021,5)
      p=q
    }
    line(p,pt(x+.53,y+.084,z+.39),.024,.02)
  }
  function ladder(x:number,y:number,z:number){
    const rust=0x846755
    for(const s of [-1,1]){
      const u=x+s*.31
      post(u,z,-1.05,y+.18,.036,rust)
      b.rod(pt(u,y+.18,z),pt(u,y+.39,z-.156),.036,rust)
      b.rod(pt(u,y+.39,z-.156),pt(u,y+.394,z-.486),.036,rust)
      b.rod(pt(u,y+.394,z-.486),pt(u,y,z-.486),.036,rust)
    }
    for(let j=0;j<7;j++)b.rod(pt(x-.31,y-j*.313,z),pt(x+.31,y-j*.313,z),.031,0xb29674)
  }
  function traps(x:number,z:number,y:number){
    for(let j=0;j<3;j++){
      const a=x+(j===2?.44:.93*j),base=y+(j===2?.44:0)
      for(const s of [-1,1]){
        for(let i=0;i<=6;i++)block(a-.39+.13*i,base+.214,z+s*.31,.025,.42,.027,0x4a635c)
        for(let i=0;i<=4;i++)block(a,base+.11*i,z+s*.31,.84,.022,.027,0x394c47)
        for(let i=0;i<=3;i++)block(a+.4*s,base+.145*i,z,.025,.026,.65,rope)
      }
      for(let i=0;i<=6;i++)block(a-.39+.13*i,base+.428,z,.022,.023,.65,tar)
    }
    for(let i=0;i<6;i++){
      const u=x+.24*i,t=y+.155,w=z+.48+.15*rnd()
      post(u,w,t-.146,t+.05,.121,i%2?0xdb5030:0xebae4b,.15)
      post(u,w,t+.05,t+.14,.146,salt,.06)
    }
  }

  // Shaded windows use a cooler tint. Keep the layout stream separate
  // from brightness so the pile proxies and navigation lights stay put.
  function pane(x:number,y:number,z:number){
    const f=.5+.5*sin(5.3*x+1.72*z+3.53*y)
    return f<.16?new Color(0x405266):new Color(1.02+2.6*f*f,.33+1.15*f,.09+.31*f)
  }

  // Pitched net houses. Roof ridge along X, cross-paned windows on the
  // long wall and both gables, salt-bleached verge boards and crooked flues.
  function shed(x:number,z:number,y:number,w:number,d:number,paint:number){
    const h=y+2.38,r=h+1.06
    block(x,y+1.18,z,w,2.36,d,paint)
    for(const s of [-1,1]){
      const wall=z+s*d*.5,end=x+s*w*.5
      b.tri(pt(end,h-.04,z-d*.5),pt(end,h-.04,z+d*.5),pt(end,r,z),paint)
      for(let i=0;i<=15;i++)block(x+w*(i/15-.5),y+1.18,wall,.044,2.36,.096,paint)
      for(let i=0;i<=10;i++)block(end,y+1.18,z+d*(i/10-.5),.085,2.36,.052,paint)
      block(end+s*.053,y+1.41,z,.032,.98,1.21,salt)
      block(end+s*.075,y+1.41,z,.026,.85,1.08,pane(end,y,z))
      block(end+s*.106,y+1.41,z,.05,.94,.058,tar)
      block(end+s*.106,y+1.4,z,.05,.042,1.2,tar)
      const edge=wall+s*.245
      const side=(a:number,b:number)=>pt(x+a*(w/2+.28),b?r:h-.08,b?z:edge)
      b.quad(side(1,0),side(-1,0),side(-1,1),side(1,1),0x46515a)
      for(const k of [-1,1])b.rod(side(k,0),side(k,1),.087,salt,.087,4)
      for(let i=1;i<15;i++)b.rod(side(i/7.5-1,0),side(i/7.5-1,1),.028,iron,.028,4)
      block(x,h-.09,edge,w+.64,.132,.142,salt)
      block(x-w*.241,y+1,wall+s*.065,.96,2,.09,tar)
      for(let i=0;i<5;i++)block(x-w*.241-.36+.18*i,y+.98,wall+s*.122,.17,1.95,.035,0x557579)
      for(const k of [-1,1]){
        const u=x+w*.183+k*.44
        block(u,y+1.39,wall+s*.09,.907,1.06,.101,salt)
        block(u,y+1.39,wall+s*.157,.801,.926,.041,pane(u,y,wall))
        block(u,y+1.39,wall+s*.19,.059,.97,.061,iron)
        block(u,y+1.43,wall+s*.19,.832,.061,.061,iron)
      }
      block(x+w*.183,y+.847,wall+s*.16,2,.094,.28,salt)
    }
    block(x,r,z,w+.64,.125,.177,tar)
    const flue=x-.31*w
    post(flue,z-.33,r-.5,r+.74,.094,iron)
    post(flue,z-.33,r+.7,r+.79,.168,iron,.093)
  }

  function pier(side:number,end:number,z:number,w:number,y:number,house:number,paint:number){
    const run=15-end
    decks.push([side*(end+run*.5),z,run*.5,w*.5,y])
    const at=(t:number)=>side*(end+run*t)
    const count=Math.ceil(run/.236),step=run/count
    // Sample contact falloff along each plank. The board edges stay
    // straight even where a coil, trap or bollard darkens the wood.
    const contacts=[
      [side*(end+.72),z-w/2+.45,.13,.13],[side*(end+.72),z+w/2-.61,.21,.12],
      [at(.28),z+w/2-.61,.21,.12],[6.141,3.576,.16,.16],[-4.361,-1.24,.16,.16],
      [7.281,3.373,.31,.25],[-5.814,-.36,.31,.25],
    ]
    if(house)contacts.push([side*house,z,1.96,w/2-.635],[side*(end+1.67),z-.31,.92,.46])
    for(let i=0;i<count;i++){
      const x=at((i+.5)/count),top=y+.013*rnd(),d=w-.046+.09*rnd(),c=pick(timbers)
      block(x,top-.07,z,step-.009,.14,d,c,true)
      const strips=Math.ceil(d/.21)
      const point=(s:number,j:number)=>{
        const p=pt(x+s*(step-.009)/2,top,z+d*(j/strips-.5))
        let light=1
        for(const [u,v,rx,rz] of contacts){
          const dx=Math.max(0,Math.abs(p.x-u)-rx),dz=Math.max(0,Math.abs(p.z-v)-rz)
          light=Math.min(light,.29+6*(dx*dx+dz*dz))
        }
        return {p,tint:new Color(c).multiplyScalar(light)}
      }
      let left=point(-1,0),right=point(1,0)
      for(let j=1;j<=strips;j++){
        const l=point(-1,j),r=point(1,j)
        b.vertex(left.p,left.tint);b.vertex(l.p,l.tint);b.vertex(right.p,right.tint)
        b.vertex(right.p,right.tint);b.vertex(l.p,l.tint);b.vertex(r.p,r.tint)
        left=l;right=r
      }
    }
    for(const s of [-1,1])block(at(.5),y-.28,z+s*(w/2-.21),run,.32,.208,tar)
    const n=Math.ceil(run/2.61)
    for(let i=0;i<=n;i++){
      const x=at(i/n)
      for(const s of [-1,1]){
        const depth=z+s*(w/2-.071)
        pile(x,depth,y)
        if(i<n)b.rod(pt(x,.105,depth-s*.16),pt(at((i+1)/n),y-.26,depth-s*.16),.083,tar,.083,4)
      }
      block(x,y-.414,z,.253,.224,w+.15,0x5b4135)
      if(i<n&&i%2===0)fender(at((i+.55)/n),z+w/2+.156,y-.49)
    }
    const a=side*(end+.72),front=z+w/2-.61
    lantern(a,z-w/2+.45,y,-side)
    cleat(a,front,y)
    if(run>3){
      cleat(at(.28),front,y)
      line(pt(a,y+.165,front),pt(at(.28),y+.165,front),.127,.029)
    }
    if(house){
      shed(side*house,z,y,3.91,w-1.27,paint)
      traps(side*(end+1.67)-.42,z-.36,y)
    }
  }
  pier(-1,3.97,-1.55,4.47,1.06,9.41,0xae3e28)
  pier(1,5.77,3.6,2.41,.93,0,0)
  pier(1,3.41,-9.32,4.15,1.14,10.15,0x33666c)
  pier(-1,12.91,-12.65,2.68,.91,0,0)
  bollard(6.141,3.576,.934)
  bollard(-4.361,-1.24,1.06)
  coil(7.281,.962,3.373)
  coil(-5.814,1.101,-.36)
  ladder(7.384,.93,5.075)
  ladder(-6.87,1.06,1.035)
  // A string of old cork floats on the near pier.
  const cord=(t:number)=>pt(8.496+t*.97,.239+2.36*(t-.5)**2,4.994)
  line(cord(0),cord(1),.59,.022)
  for(let i=1;i<=5;i++){
    const t=i/6,p=cord(t),d=pt(1,4.72*(t-.5),0).normalize()
    b.rod(p.clone().addScaledVector(d,-.068),p.clone().addScaledVector(d,.068),.099,i%2?salt:oxide,.099,9)
  }
  for(const t of [0,1]){
    const p=cord(t)
    b.rod(p,pt(p.x,.95,4.68),.021,rope)
  }

  // Faceted stone revetment. Only its continuous masonry core is solid in
  // the shallow-wave solve. Keep the channel open between the two markers.
  function beacon(x:number,z:number){
    post(x,z,.65,1.95,.942,0x696768,.71,12)
    post(x,z,1.95,3.13,.52,salt,.41,12)
    post(x,z,3.13,4.04,.41,oxide,.337,12)
    post(x,z,4.04,4.22,.715,iron,.73,14)
    post(x,z,4.22,4.99,.285,new Color(3.6,.037,.008),.285,10)
    post(x,z,4.99,5.34,.46,iron,.061,10)
    post(x,z,5.34,5.89,.028,iron)
    beacons.push(pt(x,4.63,z))
    for(let i=0;i<10;i++){
      const a=PI*i/5,beta=PI*(i+1)/5
      const rim=(t:number,h:number)=>pt(x+.61*cos(t),h,z+.61*sin(t))
      b.rod(rim(a,4.21),rim(a,4.69),.025,iron)
      b.rod(rim(a,4.69),rim(beta,4.69),.024,iron)
    }
  }
  function wall(side:number,head:number){
    const width=23-head,x=side*(head+width/2)
    block(x,-.55,-20,width,3.25,3.04,0x75655d)
    footing(x,-20,width,3.04)
    for(let i=0;i<width;i++){
      for(let j=0;j<3;j++){
        const z=-18.6+j*.41,h=1.37-.36*j+.47*rnd()
        const color=pick([0x615e58,0x8a7972,0x7d7878,0x817166])
        const u=side*(head+.29+i+rnd()*.47)
        b.rod(pt(u,-1,z),pt(u+.32*rnd(),h,z-.12),.96,color,.48+rnd()*.34,5)
      }
    }
    beacon(side*(head+1.41),-19.83)
  }
  wall(-1,10.9)
  wall(1,4.55)

  // Fishing village in tiers up both slopes. Windows share a batch with
  // the foreground so a mirror pass does not multiply the draw count.
  function cottage(side:number,x:number,y:number,z:number,w:number,d:number){
    const h=y+2.04+rnd()*2.92,peak=h+.72+rnd()*1.08,wall=pick(plaster)
    block(x,(h+y)/2,z,w,h-y,d,wall)
    const roof=pick([0x4e3c39,0x43424a,0x853f2e,0x464e54])
    for(const s of [-1,1]){
      const edge=x+s*w/2,zz=z+s*d/2
      b.tri(pt(x-w/2,h,zz),pt(x+w/2,h,zz),pt(x,peak,zz),wall)
      b.quad(pt(x,peak,z-d/2-.14),pt(x,peak,z+d/2+.14),
        pt(edge+s*.21,h-.12,z+d/2+.14),pt(edge+s*.21,h-.12,z-d/2-.14),roof)
    }
    if(rnd()<.7)block(x-.18*w,peak-.21,z+.21*d,.38,1.7,.42,tar)
    for(let j=0;j<(h-y>4?2:1);j++)for(const s of [-1,1]){
      const v=h-.997-j*1.92
      const tint=()=>rnd()<.52?iron:new Color(1.15+rnd(),.38+.31*rnd(),.109)
      // Recessed light behind a dark timber reveal and a raised lintel.
      for(const front of [false,true]){
        const center=front?pt(x+s*w*.241,v,z+d/2):pt(x-side*w/2,v,z+s*d*.248)
        const at=(u:number,y:number,t:number)=>center.clone().add(front?pt(u,y,t):pt(-side*t,y,u))
        const panel=(u:number,h:number,t:number,c:Tint)=>
          b.quad(at(-u,-h,t),at(u,-h,t),at(u,h,t),at(-u,h,t),c)
        panel(.37,.49,.027,iron)
        panel(.29,.39,.035,tint())
        panel(.023,.41,.043,tar)
        b.quad(at(-.4,.42,.03),at(.4,.42,.03),at(.4,.43,.15),at(-.4,.43,.15),salt)
      }
    }
  }
  for(const side of [-1,1]){
    const x=side*15.78
    block(x,-.55,5,3.74,3.16,50,0x6b625d)
    footing(x,5,3.74,50)
    for(let i=0;i<36;i++)block(x-side*1.83,.395,-19.26+i*1.38,.35,1.21,1.34,pick([0x574d47,0x635c54,0x786253]))
    for(let tier=0;tier<4;tier++){
      const xx=side*(19.1+6*tier)
      for(let i=-4;i<=5;i++){
        const z=i*6.36+1.36*tier+1.22*rnd()
        if(side===-1&&i===-4)continue
        const y=.89+tier*(2.3+1.47*rnd())+.84*rnd()
        block(xx,y/2-3.5,z,6.82,y+7,7.82,pick([0x343d38,0x4a5145,0x48484a]))
        if(rnd()<.82)cottage(side,xx,y,z,3.54+1.6*rnd(),3.11+2.45*rnd())
        for(let j=0;j<4;j++){
          const x=xx+side*(2+rnd()),h=4+5*rnd(),v=z-3.1+rnd()*6.15
          post(x,v,y-.35,y+.84*h,.16,tar,.018,5)
          // Irregular whorls read against the sky even several streets back.
          const lean=.46*Math.sin(x+z)
          for(let k=0;k<32;k++){
            const f=k/32,a=k*2.4+z
            const q=pt(x+lean*f,y+(.16+.7*f)*h,v)
            const u=h*(.107+.144*Math.sin(a*33)**2)*(1.-f)**.65
            const tip=pt(q.x+u*cos(a),q.y-.066*h,q.z+u*sin(a))
            const crown=pt(q.x+.15*lean,Math.min(y+h,q.y+.098*h*(1.-.56*f)),q.z)
            b.tri(q,tip,crown,k%3===0?0x3f493d:0x273c36)
            b.tri(tip,crown,pt(tip.x+.62*u*sin(a),tip.y+.04*h,tip.z-.62*u*cos(a)),0x23342f)
          }
        }
      }
    }
    // Telephone lines sag between the waterfront buildings.
    let previous:V|undefined
    for(let i=0;i<6;i++){
      const u=side*14.54,z=8.6*i-15.4,h=6+.29*rnd()
      post(u,z,.88,h,.106,tar,.075)
      block(u,h-.23,z,1.51,.09,.09,tar)
      const next=pt(u,h-.1,z)
      if(previous)line(previous,next,.74,.021,iron)
      previous=next
    }
  }

  const proxy=new MeshBasicMaterial()
  const colliders:Object3D[]=[]
  function instances(geometry:BoxGeometry|CylinderGeometry,transforms:Matrix4[],name:string){
    const mesh=new InstancedMesh(geometry,proxy,transforms.length)
    transforms.forEach((m,i)=>mesh.setMatrixAt(i,m))
    mesh.name=name
    colliders.push(mesh)
    return mesh
  }
  const piles=instances(new CylinderGeometry(1,1,1,12),posts,'Timber piles')
  const stone=instances(new BoxGeometry(),walls,'Harbor masonry')
  const port=new Mesh(b.geometry(false),portMaterial(lights))
  port.name='Fishing harbor'
  const haze=portHalos(lights,beacons)
  const floor=clearanceMap(port.geometry,1.85)
  scene.add(port,haze)
  let disposed=false
  return {
    colliders,lights,beacons,decks,
    cameraFloor:(x:number,z:number)=>Math.max(.95,floor(x,z)),
    dispose(){
      if(disposed)return
      disposed=true
      for(const mesh of [port,haze]){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
      for(const mesh of [piles,stone]){
        mesh.dispose()
        mesh.geometry.dispose()
      }
      proxy.dispose()
    },
  }
}
