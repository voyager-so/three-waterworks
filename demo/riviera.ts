import {addRanges} from './ranges'
import {bakeTown,townSun,townVisibility} from './town-light'
import {BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicNodeMaterial,
  Vector3 as V, type Node, type Scene} from 'three/webgpu'
import {attribute,cameraPosition,normalLocal,positionWorld,vec3,wgsl,wgslFn} from 'three/tsl'
import {ShellBatch} from './assets-geometry'

const detail=wgsl(`
fn ravineHash(uv:vec2f)->f32{
  var n=fract(uv.xyx*vec3f(.1197,.1071,.103));
  n+=dot(n,n.yzx+27.95);
  return fract((n.x+n.y)*n.z)-.5;
}
fn ravineNoise(p:vec2f)->f32{
  let cell=floor(p);
  let q=fract(p);
  let f=q*q*(3.-2.*q);
  return mix(mix(ravineHash(cell),ravineHash(cell+vec2f(1.,0.)),f.x),
    mix(ravineHash(cell+vec2f(0.,1.)),ravineHash(cell+1.),f.x),f.y);
}`)
const daylight=wgslFn(`fn rivieraLight(p:vec3f,c:vec3f,stone:f32,norm:vec3f,eye:vec3f,light:f32)->vec3f{
  let face=cross(dpdx(p),dpdy(p));
  let flatN=face*inverseSqrt(max(1e-16,dot(face,face)))*sign(dot(eye-p,face));
  let sun=normalize(vec3f(-.6,.42,-.48));
  let d=distance(p,eye);
  let q=vec2f(p.x-.76*p.z,p.y-.19*p.x-.044*p.z);
  let bank=ravineNoise(vec2f(.47*p.x+.32*p.z,p.y)*.53);
  let cut=ravineNoise(q*.167);
  let plane=ravineNoise(vec2f(.56,1.63)*q+cut+1.4*bank);
  let gravel=ravineNoise(q*3.68+.63*plane)*(1.-smoothstep(.11,.39,length(fwidth(p))));
  let fissure=ravineNoise(vec2f(1.82,5.1)*q+bank+plane);
  let scree=ravineNoise(p.xz*1.37+vec2f(plane,cut)+p.y*.61);
  let strata=vec3f(scree,gravel,plane)*.49+vec3f(bank,fissure,cut)*.38;
  let n=normalize(mix(flatN,norm+strata,stone));
  let lee=smoothstep(-.09,.41,cut+.53*plane+.52*gravel+.57*bank+.46*(n.y-.42));
  let grass=mix(c,vec3f(.038,.062,.019)*(.74+.64*scree),lee*stone*mix(.23,.91,smoothstep(.8,5.,p.y)));
  let wet=.56+.44*smoothstep(-.15,1.76,p.y+.57*plane);
  let rock=wet*grass*max(.32,1.+stone*(.56*cut+.69*plane+.74*gravel+.56*fissure)+.21*gravel);
  let ambient=vec3f(.39,.536,.775)*(.78+.41*n.y)*(.68+.32*light);
  let direct=vec3f(2.1,1.68,1.16)*saturate(dot(n,sun))*(1.-.26*stone)*light;
  let veil=1.-exp(-.00368*max(0.,d-54.)*(1.28-.47*smoothstep(.0,36.,p.y)));
  let haze=mix(vec3f(.656,.798,.836),vec3f(.35,.56,.755),smoothstep(0.,107.,p.y));
  return mix(rock*(ambient+direct),haze,veil);
}`,[detail])

const {sin,cos,PI,abs,exp}=Math
// Shore coordinates run right and out toward the channel from the launch view.
const world=(u:number,y:number,d:number)=>new V((-13*u-7*d)/Math.sqrt(218),y,(13*d-7*u)/Math.sqrt(218))
const polar=(a:number,y:number,r:number)=>world(sin(a)*r,y,cos(a)*r)
const peak=(x:number,w:number)=>exp(-(abs(x/w)**1.47))
const ridge=(a:number)=>1-4*abs(a-Math.floor(a)-.5)
const clay=0xb85432,white=0xf5e7c8,green=0x244b3c,shadow=0x162a37

/** A terraced fishing port and folded limestone coast around a clear sailing basin. */
export function createRiviera(scene:Scene,wide=false,high=true){
  const rocks:{x:number,z:number,radius:number}[]=[]
  const offshore=wide?30:0
  const v=(u:number,y:number,d:number)=>world(u,y,d+(wide?22:0))
  const b=new ShellBatch(70000)
  let seed=73893
  const random=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296

  function cliffs(start:number,end:number,radius:number,depth:number,
    height:number,summit:number,count:number,bands:number){
    radius+=offshore
    const rows:V[][]=[]
    const olive=new Color(0x485124)
    for(let i=0;i<=count;i++){
      const a=start+i*(end-start)/count
      const shore=Math.min(1,Math.min(i,count-i)*14/count)
      const ridgeLine=.146+.62*peak(a-summit,.27)+.22*peak(a-summit+.082,.081)
        +.079*ridge(4.412*a)+.032*ridge(10.66*a)+.019*ridge(26.17*a)
      const row:V[]=[]
      for(let j=0;j<=bands;j++){
        const t=j/bands
        const u=a+.014*sin(12*a+2+t*1.373)+.003*random()
        const f=u+.007*cos(36*u+1.64*t)+.002*sin(145*u+5*t)
        const fold=.073*ridge(f*5.89)+.033*ridge(f*13.46+.21*t)+.018*ridge(f*23.92+.15*t)
        const ledge=.031*ridge(t*3.09+.37*cos(7*u)+fold)
        const skirt=.47*t+.53*t**4
        const r=radius+depth*(skirt+.096*sin(9*u+2)+.067*cos(u*19)+fold*.9+ledge)
        const cut=.21*peak(a-.682,.056)+.12*peak(a-.53,.023)
        const y=j===0?-5:height*shore*(t*(ridgeLine+.79*fold-cut)+.26*ledge+.026*random())-.86
        row.push(polar(u,y,r))
      }
      row.push(polar(a,-4,radius+depth*1.36))
      rows.push(row)
    }
    const normals=rows.map((row,i)=>row.map((p,j)=>{
      const edge=rows[Math.min(i+1,count)][j].clone().sub(rows[Math.max(i-1,0)][j])
      const up=row[Math.min(j+1,bands)].clone().sub(row[Math.min(bands-1,Math.max(0,j-1))])
      const n=edge.cross(up).normalize()
      return n.dot(p)>0?n.negate():n
    }))
    const chalk=new Color(0xa69a84)
    const emit=(i:number,j:number)=>{
      const p=rows[i][j]
      const cover=Math.min(.96,.16+.73*(j/bands)**3+.13*sin(35*(start+i*(end-start)/count)))
      b.smooth(p,chalk.clone().lerp(olive,cover),normals[i][j])
    }
    for(let i=1;i<=count;i++)for(let j=1;j<=bands+1;j++){
      emit(i-1,j-1);emit(i,j-1);emit(i,j)
      emit(i,j);emit(i-1,j);emit(i-1,j-1)
    }
  }
  cliffs(.329,1.567,72,44,31,.686,438,16)
  cliffs(-1.688,-.677,71,42,33,-.914,257,14)
  cliffs(1.931,3.93,104,38,32,2.483,271,12)
  // Low skerries and broken scree tumble down from the nearest cliff.
  let noise=481
  const roll=()=> (noise=(Math.imul(noise,1664525)+1013904223)>>>0)/4294967296
  for(let i=0;i<189;i++){
    const a=.394+roll()*.724
    const r=72+offshore+44*(.096*sin(9*a+2)+.067*cos(a*19))-2.8*roll()
    const h=.29+roll()**3*1.17
    const peak=polar(a,h,r+.51*h)
    const angle=roll()*PI
    const flank=(j:number)=>{
      const u=angle+j*PI/3
      const base=polar(a,-.82,r)
      return [base.clone().add(world(1.42*h*cos(u),0,1.28*h*sin(u))),
        base.add(world(.87*h*cos(u),.82+(.34+.49*roll())*h,.78*h*sin(u)))]
    }
    const ring=Array.from({length:6},(_,j)=>flank(j))
    const chalk=roll()>.5?0xb1a68e:0x8b8478
    for(let j=0;j<6;j++){
      const [base,top]=ring[j],[next,edge]=ring[(j+1)%6]
      b.quad(base,next,edge,top,chalk)
      b.tri(top,edge,peak,chalk)
    }
  }
  noise=8219
  const stoneCount=b.vertexCount

  const wall=(x:number,y:number,z:number,w:number,h:number,d:number,color:number)=>{
    const a=x-w/2,c=x+w/2,l=z-d/2,r=z+d/2
    const pts=[[a,l],[c,l],[c,r],[a,r]]
    for(let i=0;i<4;i++){
      const [x0,z0]=pts[i],[x1,z1]=pts[(i+1)%4]
      const foot=new Color(color).multiplyScalar(.37)
      const a=v(x0,y,z0),c=v(x1,y,z1),l=v(x0,y+h,z0),r=v(x1,y+h,z1)
      b.vertex(a,foot);b.vertex(c,foot);b.vertex(r,color)
      b.vertex(r,color);b.vertex(l,color);b.vertex(a,foot)
    }
    b.quad(v(a,y+h,l),v(c,y+h,l),v(c,y+h,r),v(a,y+h,r),color)
  }
  function cypress(x:number,y:number,z:number,h:number){
    const at=(i:number)=>v(x+.092*h*cos(i*PI/3),y+.29*h,z+.09*h*sin(i*PI/3))
    for(let j=0;j<6;j++){
      const color=j%2?0x26412b:0x35442a
      b.tri(at(j),at(j+1),v(x,y,z),color)
      b.tri(at(j),at(j+1),v(x+.24,y+h,z),color)
    }
  }
  function house(x:number,y:number,z:number,w:number,floors:number){
    const h=floors*2.73+.31+random()*.83,d=4.1+random()*2.01
    const front=z-d/2
    const colors=[0xfab456,0xd44425,0xe59746,0xf7e5be,0xe68354,0xe69e49,0xc76649,0xf6d890]
    const shade=colors[Math.floor(random()*colors.length)]
    wall(x,y,z,w,h,d,shade)
    wall(x,y+h-.29,z,w+.17,.29,d+.2,white)
    const roof=[0x993e2b,clay,0xc46541][Math.floor(random()*3)]
    for(const s of [-1,1]){
      const end=x+s*(w/2+.34)
      b.quad(v(end,y+h,front-.37),v(end,y+h,z+d/2+.37),v(x,y+h+1.42,z+d/2+.37),v(x,y+h+1.42,front-.37),roof)
    }
    b.tri(v(x-w*.5,y+h,front),v(x+w*.5,y+h,front),v(x,y+h+1.42,front),shade)
    if(random()>.4)wall(x+.22*w,y+h+.31,z,.52,1.62,.51,0xd9b793)
    const panel=(u:number,l:number,w:number,h:number,c:number,off:number)=>
      b.quad(v(u-w/2,l,front-off),v(u+w/2,l,front-off),v(u+w/2,l+h,front-off),v(u-w/2,l+h,front-off),c)
    const awning=random()>.56
    const shutter=[green,0x245b64,0x3e6452,0x395360][Math.floor(roll()*4)]
    panel(x,y,1.023,2.18,0x572f1b,.065)
    panel(x,y+.04,.77,1.94,0x2d201b,.09)
    panel(x,y+2.16,1.22,.156,white,.11)
    for(let j=0;j<floors;j++){
      const low=y+.57+j*2.73
      for(const s of [-1,1]){
        const u=x+w*.223*s
        panel(u,low-.08,1.18,1.62,0xf3d7ae,.024)
        panel(u,low,.94,1.46,shadow,.054)
        for(const k of [-1,1])panel(u+.71*k,low,.39,1.46,shutter,.062)
        panel(u,low-.087,1.19,.131,white,.085)
      }
      // Sun-facing gable. Keep openings inset from the street frontage.
      for(const offset of [-.21,.21]){
        const u=x+w/2+.04,q=z+d*offset
        b.quad(v(u,low,q-.42),v(u,low,q+.42),v(u,low+1.35,q+.42),v(u,low+1.35,q-.42),shutter)
      }
      if(j>0&&j%2===1&&w>5){
        b.quad(v(x-w*.39,low,front-.74),v(x+w*.39,low,front-.74),v(x+w*.39,low,front),v(x-w*.39,low,front),white)
        panel(x,low+.51,.79*w,.074,green,.752)
        for(let k=-4;k<=4;k++)panel(x+.094*w*k,low,.044,.54,shadow,.757)
      }
      if(j===0&&awning){
        b.quad(v(x-w*.45,low+1.7,front),v(x+w*.45,low+1.7,front),
          v(x+w*.45,low+1.23,front-1.29),v(x-w*.45,low+1.23,front-1.29),0xf6d097)
      }
    }
  }
  // Each row stands on its own retaining wall. The narrowing tiers open a
  // view towards the ochre campanile, with orchards above the first quay.
  for(let j=0;j<5;j++){
    const z=86+j*8.57
    let x=-85+j*6
    const edge=-17-j*3.74
    while(x+5<edge){
      const span=5.92+random()*2.01
      const u=x+span/2,y=1.62+j*4.97+.94*random()+1.4*Math.sin(u*.203+j)*j*.25
      const d=z+random()*1.74
      wall(u,-3,d,span+.038,y+3,10.8,0xb39878)
      wall(u,y,d,span+.09,.187,10.94,0xe0d4b1)
      if(Math.abs(u+37.2)>4||j!==2){
        if(random()>.34||j===0)house(u,y+.18,d,span-.43-random()*1.33,1+Math.floor(random()*3))
        else for(let k=0;k<6;k++)cypress(u+random()*5-2.5,y,d+random()*6-3,4+random()*5)
        if(random()>.41)cypress(x+.17,y,d-3.63,3.7+6.1*random())
      }
      // From the beacon the ends of the upper terraces are visible.
      if(wide&&j>0&&x+span+5>=edge){
        for(let k=0;k<j;k++){
          const h=y*(j-k)/(j+1),end=x+span+1.4+2.7*k
          wall(end,-2,d,2.86,h+2,10.76,0x998567)
          for(let i=-2;i<=2;i++)cypress(end+.34*cos(i+j),h,d+i*2,4.6+1.8*sin(i*4+j))
        }
      }
      x+=span
    }
  }

  const tower=(x:number,z:number)=>{
    const color=0xeec393
    wall(x,0,z,4.43,23.4,4.43,color)
    for(const h of [12,18.2,22.9,23.32,27.93])wall(x,h,z,5.05,.33,5.05,white)
    for(const i of [-1,1])for(const j of [-1,1]){
      wall(x+1.84*i,23.6,z+1.84*j,.67,4.48,.67,white)
      wall(x+2.01*i,11.8,z+2.01*j,.45,11.47,.45,white)
    }
    wall(x,23.5,z,2.6,4.4,2.6,shadow)
    b.rod(v(x,28.22,z),v(x,34,z),3.57,0x7e4333,.073,4)
    b.rod(v(x,34,z),v(x,35.53,z),.075,shadow)
    b.rod(v(x-.49,34.97,z),v(x+.49,34.97,z),.071,shadow)
    b.rod(v(x,20.69,z-2.21),v(x,20.69,z-2.27),1.31,shadow,1.31,18)
    b.rod(v(x,20.69,z-2.27),v(x,20.69,z-2.31),1.12,white,1.12,18)
    b.rod(v(x-.71,21.04,z-2.34),v(x,20.69,z-2.34),.083,shadow)
    b.rod(v(x,20.69,z-2.34),v(x+.32,21.65,z-2.34),.063,shadow)
  }
  tower(-37.2,99)
  // Rough stone mole, harbour beacon and landing steps.
  for(let i=0;i<48;i++){
    const x=-52+i*.838,z=80-i*.421
    if(wide){
      const p=v(x,0,z-1.2)
      rocks.push({x:p.x,z:p.z,radius:3.35})
    }
    wall(x,-2,z,1.22,3.33+.05*random(),3.82,0xa18e7b)
    for(let j=0;j<3;j++){
      const center=v(x+.8*random(),-.63,z-1.7-.97*random())
      const end=v(x-.53+random(),.2+random(),z-1.74-1.7*random())
      b.rod(center,end,.78,j===0?0xb8ad9e:0x777565,.39+random()*.48,5)
    }
  }
  b.rod(v(-13,1.32,60.41),v(-13,5.23,60.41),1.35,white,.77,12)
  b.rod(v(-13,5.23,60.41),v(-13,5.63,60.41),1.17,0xb53422,1.17,12)
  b.rod(v(-13,5.6,60.41),v(-13,6.81,60.41),.47,0xd33323)
  // Riding at anchor outside the course. Curved hull stations, battened
  // triangular sails and a telltale at each masthead.
  function yacht(x:number,z:number,s:number,angle:number,c:number){
    const anchor=world(x,0,z)
    if(wide)rocks.push({x:anchor.x,z:anchor.z,radius:3.25*s})
    const p=(u:number,y:number,d:number)=>world(x+s*(u*cos(angle)-d*sin(angle)),s*y,z+s*(u*sin(angle)+d*cos(angle)))
    const edge=(i:number,k:number)=>p(i-3,.54+.043*(i-2.5)**2,k*(.76+.44*sin(i*.82)-.55*i/6))
    for(const k of [-1,1]){
      for(let i=0;i<6;i++){
        const a=edge(i,k),d=edge(i+1,k)
        b.quad(a,d,p(i-2,-.46,k*.34),p(i-3,-.46,k*.34),c)
        b.quad(a,d,edge(i+1,0),edge(i,0),white)
      }
      const cloth=(h:number,t:number)=>p(k*(.18+(k>0?2.21:3.07)*t*(1-h)),1.26+h*(k>0?5.71:7.449),.46*sin(t*PI)*(1-h))
      for(let j=0;j<5;j++){
        const t=j/5
        b.tri(cloth(0,t),cloth(0,t+.2),cloth(1,0),j===4&&k<0?c:0xf8f4e2)
      }
    }
    b.rod(p(0,.51,0),p(0,9,0),.049,0x494d55,.033,5)
    b.tri(p(0,9,0),p(0,8.69,0),p(-1.1,8.73,.31),0xce3231)
  }
  yacht(17,66,.77,.06,0x315376)
  yacht(29,82,.94,-.57,0xc05439)
  yacht(-16,48,.68,.43,0x172f58)
  yacht(-41,-31,.97,1.23,0x1f524e)
  yacht(66,-38,.8,.28,0x315376)

  // Quayside timbers and mooring posts above the rocks.
  for(const u of [-44,-31,-25]){
    wall(u,.52,73,2,.28,13.95,0x684934)
    for(const side of [-1,1])for(let j=0;j<5;j++){
      const p=u+side*.83,z=66.41+3.18*j
      b.rod(v(p,-1.6,z),v(p,1.31,z),.157,0x412e24,.143,6)
      b.rod(v(p,1.281,z),v(p,1.439,z),.147,white,.147,6)
    }
  }
  const geometry=b.build()
  const stone=new Float32Array(geometry.attributes.position.count)
  stone.fill(1,0,stoneCount)
  geometry.setAttribute('stone',new Float32BufferAttribute(stone,1))
  // The town shadow baker works in a 64 m square. A height-dependent
  // shear matches this coast's sun direction before scaling to that tile.
  const shear=new V(townSun.x/townSun.y+.6/.42,0,townSun.z/townSun.y+.48/.42)
  const pos=geometry.attributes.position
  const tile=new BufferGeometry()
  const samples=new Float32BufferAttribute(pos.count*3,3)
  for(let i=0;i<pos.count;i++){
    const y=pos.getY(i)
    samples.setXYZ(i,(pos.getX(i)+y*shear.x)/2.25,y/2.25,(pos.getZ(i)-100+y*shear.z)/2.25)
  }
  tile.setAttribute('position',samples)
  const shadows=bakeTown(tile)
  tile.dispose()
  const st=positionWorld.add(vec3(shear).mul(positionWorld.y)).sub(vec3(0,0,100)).div(2.25)
  const light=townVisibility(shadows)(st)
  const paint=new MeshBasicNodeMaterial({side:DoubleSide})
  paint.colorNode=daylight({norm:normalLocal,p:positionWorld,c:attribute('color','vec3'),stone:attribute('stone','float'),light,
    eye:cameraPosition}) as Node<'vec3'>
  const coastMesh=new Mesh(geometry,paint)
  coastMesh.name='Sailing coast'
  const ranges=addRanges(coastMesh,'sail',wide,high)
  scene.add(coastMesh)
  return {geometry,rocks,dispose(){
    ranges()
    coastMesh.removeFromParent()
    geometry.dispose()
    paint.dispose()
    shadows.dispose()
  }}
}
