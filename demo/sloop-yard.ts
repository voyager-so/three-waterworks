import {bevel} from './boat-fittings'
import {Float32BufferAttribute,Vector3 as V} from 'three/webgpu'
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js'
import {Hardware,type BoatLines} from './boat-lines'
import {type Tint} from './assets-geometry'
import {sloopLines,sloopSection} from './sloop-hull'

const {cos,sin,PI}=Math
const tau=2*PI
const v=(x:number,y:number,z:number)=>new V(x,y,z)
const red=0xf93617,chine=0x76190f,copper=0xe68a35,cream=0xfbf3d4,navy=0x122435
const steel=0xa7b7bb,rubber=0x172329,slate=0x405161,teak=0xaf6833,wood=0x8d5027
export const gooseneck=v(0,1.64,.63)

class Yard extends Hardware {
  finish=0
  tags:number[]=[]
  override vertex(p:V,tint:Tint){
    super.vertex(p,tint)
    this.tags.push(tint===steel?3:tint===teak?2:this.finish)
  }
  build(){
    const g=this.geometry(false)
    g.setAttribute('finish',new Float32BufferAttribute(this.tags,1))
    const smooth=mergeVertices(g,.00001)
    g.dispose()
    smooth.computeVertexNormals()
    return smooth
  }
  box(x:number,y:number,z:number,w:number,h:number,d:number,c:Tint){
    bevel(this,v(x,y,z),w,h,d,c)
  }
  pipe(points:V[],r:number,c:Tint,n=6){
    for(let i=1;i<points.length;i++)this.rod(points[i-1],points[i],r,c,r,n)
  }
  ring(x:number,y:number,z:number,r:number,h:number,c:Tint,end=r,n=16){
    this.rod(v(x,y,z),v(x,y+h,z),r,c,end,n)
  }
  plank(x:number,y:number,z:number,w:number,h:number,d:number,n:number){
    this.finish=0
    this.box(x,y,z,w,h,d,navy)
    this.finish=2
    for(let i=0;i<n;i++)this.box(x+((i+.5)/n-.5)*w,y+h*.5,z,w/n-.005,.01,d-.011,
      [0xbb7a46,teak,0xb9753d,0xb16831,0xb16c3a][i%5])
    this.finish=0
  }
}

function hull(b:Yard){
  const stops=[...sloopLines.map(line=>line[0].z),-3.07,-.56].sort((x,y)=>x-y)
  for(let i=1;i<stops.length;i++){
    const lo=stops[i-1],hi=stops[i]
    const cut=lo>=-3.07&&hi<=-.56
    const a=sloopSection(lo),c=sloopSection(hi)
    for(const side of [1,-1]){
      const at=(ring:V[],k:number)=>ring[(side*k+10)%10]
      const skin=(a:V,d:V,e:V,f:V,tint:Tint)=>{
        if(side>0)b.quad(a,d,e,f,tint)
        else b.quad(a,f,e,d,tint)
      }
      b.finish=1
      for(let j=0;j<3;j++)skin(at(a,j),at(a,j+1),at(c,j+1),at(c,j),j<2?0x1b3043:chine)
      let last=0
      for(const [end,tint] of [[.057,cream],[.075,navy],[.093,cream],[.838,red],[.866,cream],
          [.904,red],[.934,copper],[.966,navy],[1,rubber]]){
        const pt=(ring:V[],t:number)=>at(ring,3).clone().lerp(at(ring,4),t)
        skin(pt(a,last),pt(a,end),pt(c,end),pt(c,last),tint)
        last=end
      }
      b.finish=0
      const deck=(ring:V[])=>cut?at(ring,4).clone().lerp(ring[5],1-.703/ring[4].x):ring[5]
      skin(at(a,4),deck(a),deck(c),at(c,4),cream)
      if(cut){
        const q=deck(a),r=deck(c)
        skin(q,v(q.x,.204,q.z),v(r.x,.204,r.z),r,slate)
        if(lo===-3.07)b.quad(q,a[5],v(0,.204,q.z),v(q.x,.204,q.z),navy)
        if(hi===-.56)b.quad(r,c[5],v(0,.204,r.z),v(r.x,.204,r.z),navy)
      }
    }
  }
  b.finish=1
  for(const id of [0,sloopLines.length-1]){
    const ring=sloopLines[id]
    for(let j=1;j<9;j++)b.tri(ring[0],ring[id?j:j+1],ring[id?j+1:j],id?red:chine)
  }
}

function fittings(b:Yard){
  b.finish=1
  const port=(x:number,y:number,z:number,r:number,c:Tint)=>{
    b.rod(v(x,y,z+.014),v(x,y,z-.012),r,c,r,14)
  }
  // Transom boot stripe, scuppers and pintle reinforcement.
  const transom=sloopLines[0]
  for(const s of [-1,1]){
    function edge(t:number){
      const a=transom[3].clone().lerp(transom[4],t)
      return v(s*a.x,a.y,-3.503)
    }
    for(const [u,w,col] of [[.054,.091,cream],[.853,.878,cream],[.914,.961,navy]]){
      const a=edge(u),c=edge(w)
      b.quad(v(0,a.y,a.z),a,c,v(0,c.y,c.z),col)
    }
    port(s*.58,.237,-3.512,.043,steel)
    port(s*.58,.237,-3.525,.032,rubber)
    port(s*.70,.486,-3.512,.024,steel)
    b.box(.718*s,.61,-3.3,.121,.024,.18,slate)
    b.rod(v(.718*s,.635,-3.37),v(.718*s,.673,-3.37),.018,steel)
    b.rod(v(.718*s,.635,-3.23),v(.718*s,.673,-3.23),.018,steel)
    b.rod(v(.718*s,.673,-3.424),v(.718*s,.673,-3.175),.019,steel)
  }
  b.box(0,.261,-3.513,.23,.371,.028,carbon)
  for(const y of [.124,.37])for(const s of [-1,1])port(s*.091,y,-3.533,.012,steel)
  // Folded boarding ladder and aft horseshoe rail.
  for(const x of [-.54,-.245]){
    b.box(x,.464,-3.534,.078,.128,.065,slate)
    b.pipe([v(x,.478,-3.563),v(x,.528,-3.593),v(x,.932,-3.593)],.016,steel)
  }
  for(const y of [.584,.76,.936])b.box(-.393,y,-3.593,.32,.034,.061,teak)
  for(const s of [-1,1])b.pipe([v(s*.822,1.049,-3.31),v(s*.774,1.035,-3.431),
    v(s*.656,1.029,-3.44),v(s*.656,.595,-3.431)],.014,steel)
  b.box(.643,.951,-3.462,.131,.078,.061,rubber)
  b.box(.643,.96,-3.498,.109,.052,.017,cream)
  // Flush forehatch and low grab rails on the coachroof.
  b.box(0,.70,2.146,.521,.113,.495,steel)
  b.finish=4
  b.box(0,.762,2.146,.48,.015,.451,0x15384a)
  b.finish=1
  for(const s of [-1,1]){
    b.pipe([v(.424*s,1.065,-.364),v(.424*s,1.12,-.364),v(.39*s,1.053,.533),
      v(.39*s,.981,.533)],.016,teak)
    b.pipe([v(.268*s,.711,2.684),v(.2*s,.759,3.104),v(0,.799,3.296)],.009,navy)
  }
}

function gear(b:Yard){
  // Closed elliptical sections through the fin keel and transom rudder.
  function foil(rows:number[][],tint:number){
    const at=([y,z,w,r]:number[],u:number)=>v(w*cos(u)*(1+.22*sin(u)),y,z+r*sin(u))
    for(let j=1;j<rows.length;j++)for(let i=0;i<20;i++){
      const u=i*tau/20,w=(i+1)*tau/20
      b.quad(at(rows[j-1],u),at(rows[j],u),at(rows[j],w),at(rows[j-1],w),tint)
    }
  }
  b.finish=1
  foil([[-1.51,-.38,.054,.243],[-1.17,-.34,.067,.29],[-.61,-.27,.089,.399],[-.32,-.21,.122,.55]],0x345060)
  foil([[-1.58,-.41,.002,.014],[-1.562,-.41,.091,.36],[-1.483,-.41,.168,.651],
    [-1.398,-.41,.098,.46],[-1.38,-.41,.021,.171]],navy)
  foil([[-.98,-3.58,.002,.011],[-.92,-3.58,.037,.137],[-.31,-3.54,.054,.167],
    [.09,-3.69,.044,.098],[.41,-3.68,.038,.074],[.43,-3.68,.001,.001]],cream)
  for(const y of [.124,.37]){
    b.box(0,y,-3.56,.165,.051,.164,steel)
    b.ring(0,y-.04,-3.64,.054,.119,navy)
  }
  b.ring(0,.39,-3.635,.032,.374,slate)
  b.finish=2
  b.pipe([v(0,.763,-3.635),v(0,.832,-3.28),v(.061,.761,-2.19)],.029,teak,12)
  b.finish=1
  b.rod(v(.061,.761,-2.19),v(.436,.823,-1.967),.013,carbon)
  b.rod(v(.436,.823,-1.967),v(.54,.842,-1.896),.023,rubber)
}

function cabin(b:Yard,detail:boolean){
  b.plank(0,.199,-1.813,1.414,.036,2.522,17)
  for(const s of [-1,1]){
    b.box(s*.558,.378,-1.812,.312,.315,2.52,cream)
    b.plank(s*.553,.531,-1.809,.294,.047,2.48,5)
    b.box(s*.731,.601,-1.84,.137,.14,2.44,cream)
    b.plank(s*.731,.676,-1.84,.133,.026,2.438,2)
    b.box(s*.573,.56,-3.11,.577,.102,.114,rubber)
  }
  // Raised coachroof. Its sloped sides carry recessed smoked portlights.
  const stations=[[-.584,.615,.946],[-.431,.735,1.061],[.57,.69,.993],[1.18,.537,.887],[1.73,.271,.754]]
  function at([z,w,h]:number[],s:number,u:number){
    return v(s*w*(1-.211*u),.581+(h-.581)*u,z)
  }
  for(let i=1;i<stations.length;i++){
    const a=stations[i-1],c=stations[i]
    for(const s of [-1,1]){
      for(const [low,high] of [[0,.32],[.32,.79],[.79,1]]){
        const glass=low===.32&&i!==1&&i!==4
        b.finish=glass?4:0
        b.quad(at(a,s,low),at(c,s,low),at(c,s,high),at(a,s,high),glass?0x113146:cream)
      }
      b.finish=0
      b.quad(at(a,s,1),at(c,s,1),v(0,c[2]+.052,c[0]),v(0,a[2]+.052,a[0]),cream)
      if(i===2||i===3){
        b.finish=1
        const lo=at(a,s,.29),hi=at(a,s,.82)
        b.rod(lo,hi,.022,navy)
        b.rod(hi,at(c,s,.82),.012,steel)
        if(detail){
          // Glazing rubber with a raised outer lip and retaining screws.
          for(const h of [.32,.79])b.rod(at(a,s,h),at(c,s,h),.011,rubber)
          if(i===3)b.rod(at(c,s,.31),at(c,s,.81),.017,navy)
          for(const h of [.28,.85])for(const t of [.06,.5,.94]){
            const p=at(a,s,h).lerp(at(c,s,h),t)
            b.rod(p,p.clone().add(v(s*.01,.005,0)),.008,steel)
          }
        }
      }
    }
  }
  for(const row of [stations[0],stations[4]]){
    const low=at(row,-1,0),high=at(row,-1,1)
    b.quad(low,high,at(row,1,1),at(row,1,0),cream)
    b.tri(high,at(row,1,1),v(0,row[2]+.052,row[0]),cream)
  }
  b.finish=4
  b.box(0,.697,-.617,.616,.554,.093,0x132a35)
  b.finish=2
  b.box(0,.992,-.589,.755,.058,.199,wood)
  for(const s of [-1,1])b.box(.344*s,.692,-.637,.054,.559,.091,teak)
  b.finish=1
  b.box(0,1.116,-.171,.64,.069,.551,rubber)
  b.box(0,1.153,-.171,.551,.021,.479,slate)
  if(detail){
    // Separate drop boards slip into two vertical channels, below the
    // smoked top light. The hasp spans the joint with the sliding hatch.
    for(const s of [-1,1]){
      b.box(.302*s,.701,-.679,.028,.538,.025,wood)
      b.ring(.115*s,1.159,-.401,.014,.031,steel)
      b.box(.291*s,1.151,-.161,.023,.022,.51,steel)
      for(const y of [.493,.71,.903]){
        b.rod(v(.345*s,y,-.68),v(.345*s,y,-.69),.009,steel)
      }
    }
    b.finish=2
    for(let i=0;i<3;i++)b.box(0,.484+i*.119,-.67,.587,.113,.025,[teak,wood,0xa76539][i])
    b.box(0,.79,-.673,.604,.026,.032,teak)
    b.box(0,.956,-.679,.609,.024,.03,wood)
    b.finish=1
    b.box(0,.97,-.696,.056,.094,.016,steel)
    b.rod(v(0,.948,-.703),v(0,.948,-.728),.011,slate)
    b.rod(v(-.032,.948,-.729),v(.032,.948,-.729),.008,steel)
  }
  b.rod(v(-.12,1.19,-.401),v(.12,1.19,-.401),.012,steel)
}

function rigging(b:Yard,detail:boolean){
  b.finish=1
  b.ring(0,.823,.63,.081,8.71,steel,.037,20)
  b.ring(0,1.565,.63,.103,.156,slate)
  b.ring(0,9.46,.63,.062,.103,navy)
  b.rod(v(0,9.57,.63),v(0,9.796,.63),.006,carbon)
  b.rod(v(-.123,9.784,.63),v(.161,9.784,.63),.01,carbon)
  b.tri(v(-.123,9.742,.63),v(-.123,9.831,.63),v(-.046,9.784,.63),red)
  b.rod(v(0,8.47,.649),v(0,.799,3.296),.007,steel)
  b.rod(v(0,9.51,.592),v(0,.632,-3.384),.005,carbon)
  b.box(0,.687,-2.691,1.67,.042,.069,slate)
  for(const s of [-1,1]){
    const spread=v(s*.879,4.526,.393)
    b.rod(v(0,4.5,.63),spread,.029,steel,.017,10)
    const chain=v(s*1.068,.616,.061)
    b.pipe([v(0,9.306,.63),spread,chain],.0058,steel)
    b.rod(v(0,4.52,.63),v(s*1.053,.607,-.366),.006,steel)
    b.rod(chain,v(s*1.058,.942,.091),.021,slate)
    b.rod(v(s*.039,9.32,.556),v(s*.067,1.076,.523),.0051,s<0?red:navy)
    b.box(s*.93,.616,.028,.056,.035,1.02,navy)
    for(const z of [-2.89,-.883,.133,1.893]){
      const p=sloopSection(z)[4]
      if(detail){
        const x=s*(p.x-.109)
        b.box(x,p.y+.012,z,.072,.022,.181,slate)
        for(const d of [-1,1]){
          b.ring(x,p.y+.02,z+d*.041,.024,.052,steel,.016)
          b.ring(x,p.y+.02,z+d*.074,.009,.008,steel)
        }
      }else b.box(s*(p.x-.109),p.y+.032,z,.067,.061,.161,steel)
      b.rod(v(s*(p.x-.109),p.y+.064,z-.146),v(s*(p.x-.109),p.y+.064,z+.146),.022,steel)
    }
    // Toe rail, lifelines, bow pulpit and pushpit.
    let last:V|undefined
    for(const z of [-3.31,-2.07,-.682,.552,1.74,2.67,3.28]){
      const p=sloopSection(z)[4]
      const foot=v(s*(p.x-.042),p.y-.012,z)
      const tip=v(foot.x,p.y+.46,z)
      b.rod(foot,tip,.0154,steel)
      b.ring(foot.x,p.y,foot.z,.036,.042,slate)
      if(detail){
        b.ring(foot.x,p.y+.035,z,.028,.024,steel,.019)
        b.ring(foot.x,tip.y-.019,z,.021,.029,steel,.017)
        b.ring(foot.x,tip.y-.23,z,.02,.023,slate)
      }
      if(last){
        const guard=z===3.28||z===-2.07
        b.rod(last,tip,guard?.015:.0054,guard?steel:carbon)
        b.rod(last.clone().add(v(0,-.217,0)),tip.clone().add(v(0,-.217,0)),.004,carbon)
      }
      last=tip
    }
    // Self-tailing winches.
    for(const z of [-1.33,-.9]){
      const x=.877*s
      b.ring(x,.543,z,.103,.078,carbon)
      b.ring(x,.621,z,.086,.077,steel,.067)
      b.ring(x,.697,z,.091,.031,navy)
      b.ring(x,.728,z,.056,.028,steel)
      b.ring(x,.756,z,.037,.009,carbon)
      if(detail){
        b.ring(x,.605,z,.104,.009,steel)
        b.ring(x,.716,z,.093,.007,steel)
        b.ring(x,.761,z,.026,.011,steel)
        b.ring(x,.771,z,.018,.002,rubber,.017,8)
        b.pipe([v(x,.738,z+.046),v(x,.746,z+.092),v(x+.043*s,.735,z+.091)],.009,steel)
      }
      // Three turns of the jib sheet around the tapered winch drum.
      const turns=[]
      for(let i=0;i<=54;i++){
        const az=tau*i/18,r=.092-i*.00025
        turns.push(v(x+r*cos(az),.634+.00095*i,z+r*sin(az)))
      }
      b.pipe(turns,.0088,z===-1.33?cream:red)
      b.rod(turns[0],v(x+.039*s,.706,z-.232),.0088,z===-1.33?cream:red)
    }
    const coil=[]
    for(let i=0;i<=125;i++){
      const az=tau*i/25,r=.039+i*.00056
      coil.push(v(s*(.546+r*cos(az)),.57+.002*sin(az*3),-2.482+r*1.8*sin(az)))
    }
    b.pipe(coil,.0074,s<0?cream:red)
    b.pipe([v(.86*s,.646,-1.31),v(.901*s,.626,-.53),v(.92*s,.633,.75)],.009,red)
  }
  b.rod(v(-.11,1.218,3.28),v(.11,1.218,3.28),.014,steel)
}

const carbon=0x213143
export function sloopYard(wires?:BoatLines){
  const b=new Yard(11000,wires)
  hull(b);gear(b);cabin(b,!!wires);rigging(b,!!wires);fittings(b)
  return b.build()
}

export function boomGeometry(){
  const b=new Yard()
  b.finish=1
  b.box(0,0,-1.68,.098,.138,3.36,slate)
  b.box(0,.064,-1.686,.103,.035,3.32,steel)
  for(const z of [-.163,-.672,-2.78,-3.296])b.box(0,-.024,z,.118,.143,.079,navy)
  b.pipe([v(0,-.075,-2.81),v(0,-.163,-2.81),v(0,-.163,-2.731),v(0,-.075,-2.731)],.017,steel)
  return b.build()
}
