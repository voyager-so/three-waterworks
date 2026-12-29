import { createPlants,shadePlants,type Plant } from './plants'
import { AdditiveBlending, Color, DoubleSide, Mesh, MeshBasicMaterial, MeshBasicNodeMaterial,
  Vector3 as V, type Node, type Scene } from 'three/webgpu'
import { attribute, cameraPosition, positionWorld, wgslFn } from 'three/tsl'
import { Batch } from './assets-geometry'

const {sin,cos,abs,exp,PI}=Math
const saturate=(t:number)=>Math.min(1,Math.max(0,t))
const direction=Math.atan2(.55,.74)
const radial=(a:number,r:number,y:number)=>new V(sin(a-direction)*r,y,-cos(a-direction)*r)
const bell=(x:number,w:number)=>exp(-((x/w)**2))
const ridge=(a:number)=>1-4*abs(a-Math.floor(a)-.5)

const moonlight=wgslFn(`fn inletShade(p:vec3f,eye:vec3f,c:vec3f)->vec3f{
  let moon=normalize(vec3f(-.55,.36,-.74));
  let delta=p-eye;
  let distanceM=length(delta);
  let d=normalize(delta);
  let face=cross(dpdx(p),dpdy(p));
  let n=face*inverseSqrt(max(1e-15,dot(face,face)))*sign(dot(-d,face));
  let lunar=saturate(dot(n,moon));
  let front=saturate(dot(d.xz,normalize(moon.xz)));
  let haze=mix(vec3f(.008,.017,.041),vec3f(.035,.058,.105),pow(front,5.));
  let veil=1.-exp(-max(0.,distanceM-29.)*.0076*(1.27-.46*smoothstep(0.,20.,p.y)));
  let grain=.93+.11*cos(1.47*p.x-.33*p.z+sin(2.3*p.y))+.085*sin(3.61*p.z+.74*p.y);
  let fill=vec3f(.033,.048,.096)*(.72+.28*n.y);
  let side=vec3f(.123,.193,.338)*lunar;
  let occupied=1.-smoothstep(51.,83.,distanceM);
  let spill=exp(-abs(p.y-2.3)*.73)*occupied;
  let stone=c*grain*(fill+side+vec3f(.071,.029,.009)*spill);
  let lit=select(stone,c,c.r>.72);
  return mix(lit,haze,veil);
}`)

/** Stepped submarine shelves, two drowned volcanic rims and isolated fishing
 * houses. Local bearing zero points through the channel towards the moon. */
export function createNightInlet(scene:Scene){
  const b=new Batch(82000),glow=new Batch(3800)
  let seed=419
  const rand=()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296
  const ash=0x656257,moss=0x3e493b,basalt=0x434344
  function rim(start:number,end:number,shore:number,depth:number,height:number,peak:number,cols:number){
    const previous:V[]=[]
    const bands=10
    for(let i=0;i<=cols;i++){
      const a=start+(end-start)*i/cols
      const toe=saturate(Math.min(i,cols-i)*21/cols)
      const slope=.19+.42*bell(a-peak,.16)+.23*bell(a-peak-.106,.065)+.15*bell(a-peak+.22,.097)
      const shoulder=slope+.006*ridge(a*132.76)+.009*ridge(a*57.72)+.017*ridge(a*37.4)+.009*ridge(a*77.3)+.079*ridge(a*4.23)+.045*ridge(a*9.12)+.02*ridge(a*21.73)
      const row:V[]=[]
      for(let j=0;j<=bands;j++){
        const t=j/bands
        const g=a+.036*sin(7*a+.41)*t+.016*sin(28*a+.43*t)
        const flute=.093*ridge(g*8.7+.12*t)+.047*ridge(g*17+.07*t)+.022*ridge(35*g)
        const r=shore+depth*(.12+.74*t+.075*cos(9*a)+flute*(1.-t*.69))
        const y=j===0?-3:height*toe*(shoulder*t**1.13+.48*flute*t+.018*rand())-.72
        row.push(radial(a,r,y))
      }
      row.push(radial(a,shore+depth,-3))
      if(i>0)for(let j=1;j<row.length;j++){
        const c=j>6?ash:j<3?basalt:moss
        b.quad(previous[j-1],row[j-1],row[j],previous[j],c)
      }
      for(let j=0;j<row.length;j++)previous[j]=row[j]
    }
  }
  rim(.159,2.97,154,85,82,.481,348)
  rim(-3.36,-.158,161,71,74,-.347,347)
  rim(.316,1.812,78,61,45,.716,254)
  rim(-2.68,-.375,88,55,48,-.829,258)
  rim(1.685,4.29,67,48,22,3.17,189)

  const windows:V[]=[]
  const grove:Plant[]=[]
  let seedling=319
  const leaf=()=> (seedling=Math.imul(seedling,1664525)+1013904223>>>0)/4294967296
  function lamp(p:V,a:number,w:number,h:number){
    const spot=(u:number,y:number)=>p.clone().add(radial(a+PI/2,u,y))
    const amber=new Color(1.74,.48+rand()*.46,.117).multiplyScalar(.51+.73*rand())
    b.quad(spot(-w,0),spot(w,0),spot(w,h),spot(-w,h),amber)
    // A faint coloured spill outlives the hot core. Taper it radially
    // rather than interpolating a single bright vertex to the perimeter.
    const center=p.clone().add(radial(a,-.083,h*.5))
    if(w>.11)windows.push(center)
    const size=.75+1.4*w
    const point=(i:number,r:number)=>center.clone().add(radial(a+PI/2,r*size*cos(i*PI/6),r*size*sin(i*PI/6)))
    const tint=amber.clone().multiply(new Color(.19,.113,.047))
    for(let i=0;i<12;i++){
      let c=tint,r=0
      for(const [d,intensity] of [[.17,.54],[.42,.128],[.81,.022],[1.29,0]]){
        const next=tint.clone().multiplyScalar(intensity)
        glow.vertex(point(i,r),c);glow.vertex(point(i,d),next);glow.vertex(point(i+1,d),next)
        if(r>0){
          glow.vertex(point(i+1,d),next);glow.vertex(point(i+1,r),c);glow.vertex(point(i,r),c)
        }
        c=next
        r=d
      }
    }
  }
  function village(start:number,arc:number,shore:number,count:number,layout:number){
    const radius=(a:number)=>shore+3.6*sin(a*13)+2.51*cos(22*a)+.65*sin(a*53)
    const elevation=(a:number)=>saturate((a-start)*9)*saturate((start+arc-a)*9)
    const bank=(a:number,j:number)=>{
      const t=j/6
      const y=elevation(a)*(1.19*t+5*t**4*(.82+.18*sin(11*a)+.09*cos(47*a)+.065*sin(128*a)))
      return radial(a,radius(a)+t*14,j===0?-1.8:y+.11*sin(42*a))
    }
    for(let i=0;i<120;i++){
      const a=start+arc*i/120,d=a+arc/120
      for(let j=0;j<6;j++)b.quad(bank(a,j),bank(d,j),bank(d,j+1),bank(a,j+1),j<2?ash:moss)
      b.quad(bank(a,6),bank(d,6),radial(d,radius(d)+22,-2),radial(a,radius(a)+22,-2),moss)
      if(i>2&&i<118&&abs(sin(a))*(radius(a)+8)>18){
        const h=3.7+2.11*sin(19*a)+1.07*cos(41*a)+leaf()*3.23
        if(i%3===1)grove.push({kind:'island',root:bank(a,leaf()<.48?5:6).add(new V(0,-.66,0)),height:h})
        if(leaf()<.53)grove.push({kind:'sumac',root:bank(a,4).add(new V(0,-.34,0)),height:1.6+3*leaf(),width:1.36})
      }
    }
    // Independent layout seeds keep the lanterns and the open channel
    // in place as the vegetation changes.
    seed=layout
    for(let i=0;i<count;i++){
      const a=start+.094+i*(arc-.186)/(count-1)+.025*(rand()-.5)
      const terrace=rand()**2
      const center=radial(a,radius(a)+.45+9.6*terrace,.61+2.49*terrace)
      const v=(x:number,y:number,z:number)=>center.clone().add(radial(a,z,y)).add(radial(a+PI/2,x,0))
      const h=1.99+.62*rand()
      b.quad(v(-2,0,0),v(2,0,0),v(2,h,0),v(-2,h,0),0x987357)
      for(const s of [-1,1]){
        b.quad(v(s*2,0,0),v(s*2,0,3),v(s*2,h,3),v(s*2,h,0),basalt)
        const z=s===1?3.46:-.46
        b.quad(v(-2.45,h,z),v(2.45,h,z),v(1.5,h+1.62,1.5),v(-1.5,h+1.62,1.5),0x4d4336)
        b.tri(v(s*2.45,h,3.46),v(s*2.45,h,-.46),v(s*1.5,h+1.62,1.5),0x695b4c)
        for(const x of [-1.74,1.74])b.rod(v(x,-1.6-2*terrace,s===1?2.7:0),v(x,h,s===1?2.7:0),.101,basalt)
      }
      b.quad(v(-2.2,0,-.64),v(2.2,0,-.64),v(2.2,0,2.99),v(-2.2,0,2.99),ash)
      if(rand()>.28){
        const offset=rand()-.91
        const height=.29+rand()*.34
        lamp(v(offset,.83,-.019),a,.128,height)
        if(rand()>.47)lamp(v(offset+.36,.83,-.019),a,.128,height)
      }
      if(rand()>.31)lamp(v(1.38,1.03+.48*rand(),-.036),a,.078,.226)
      if(rand()>.62){
        const p=v(-1.86,1.54,-.51)
        b.rod(v(-1.86,0,-.51),p,.044,basalt)
        lamp(p,a,.095,.2)
      }
    }
  }
  village(.339,1.07,41,7,679527339)
  village(-1.265,.974,64,9,3609312567)
  village(2.48,.856,52,5,4183735229)
  const rock=new MeshBasicNodeMaterial({side:DoubleSide})
  rock.colorNode=moonlight({p:positionWorld,eye:cameraPosition,c:attribute('color','vec3')}) as Node<'vec3'>
  const islands=new Mesh(b.geometry(false),rock)
  const sun=new V(-.55,.36,-.74).normalize()
  shadePlants(islands.geometry,grove,sun)
  const plants=createPlants(scene,grove,{sun,key:new Color(.046,.086,.19),fill:new Color(.017,.031,.059),
    haze:new Color(.013,.026,.055),density:.005,clear:29})
  const flare=new MeshBasicMaterial({vertexColors:true,side:DoubleSide,transparent:true,
    depthWrite:false,blending:AdditiveBlending,forceSinglePass:true})
  const lights=new Mesh(glow.geometry(false),flare)
  islands.name='Volcanic inlet'
  lights.name='Village lanterns'
  scene.add(islands,lights)
  return {windows,ready:plants.ready,update:plants.update,dispose(){
    plants.dispose()
    scene.remove(islands,lights)
    islands.geometry.dispose()
    lights.geometry.dispose()
    rock.dispose()
    flare.dispose()
  }}
}
