import { Color, Vector3 as V } from 'three/webgpu'
import { cliffRings } from './assets-coast'
import { IslandBatch, palm } from './assets-landmarks'
import { SUN } from '../src/waves'

/** Backlit limestone knolls and a lateen-rigged outrigger mark the open channel. */
export function karst() {
  const b=new IslandBatch(64000)
  const haze=new Color(0x9ac8d1),sun=new V(...SUN.reef).normalize()
  let seed=914
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  function islet(x:number,z:number,r:number,h:number,trees=0) {
    const n=35, steps=16
    const phase=rand()*6,dx=rand()*.65-.2
    const d=Math.hypot(x,z)
    b.setHaze(haze,Math.min(.75,Math.pow(d/195,1.65)))
    const rows:V[][]=[]
    const limestone=new Color(0x897963),forest=new Color(0x435b21)
    for(let j=0;j<=steps;j++){
      const f=j/steps
      const ring:V[]=[]
      for(let i=0;i<n;i++){
        const t=i*Math.PI*2/n
        const noise=.23*Math.sin(t*3+phase)+.12*Math.cos(t*5+1.7*f)+.07*Math.sin(t*11+phase)+rand()*.05
        const taper=d>74?1.1:2.35
        const width=(1+noise-.094*Math.max(0,Math.cos(9*t+phase+f))**4)*(1-f**taper)**.56
          *(.95-.24*f+.024*Math.cos(19*f+phase+t*5))
        const y=f*h+(j===0?-2:.107*h*Math.sin(3*t+phase+f)*Math.sin(f*Math.PI)+.29*h*(rand()-.5)/steps)
          +.07*h*Math.sin(t*8+phase)*Math.sin(f*Math.PI)
        ring.push(new V(x+r*(width*Math.cos(t)+f*dx),y,z+r*width*.83*Math.sin(t)))
      }
      rows.push(ring)
    }
    cliffRings(b,rows,limestone,forest,sun,h>1)
    for(let i=0;i<trees;i++){
      const a=2.4*i+phase
      palm(b,new V(x+r*(dx+.37*Math.cos(a)),.75*h,z+r*.33*Math.sin(a)),2.7+3*rand(),a)
    }
  }
  // Distinct cluster silhouettes on either side of a gap in the horizon.
  for(const [x,z,r,h,n] of [
    [-114,-54,37,15],[-104,-76,22,19],[-92,-84,14,14],[-78,-87,11,6],
    [-35,-143,39,17],[-43,-117,23,14],[-69,-125,14,9],[-57,-117,12,5],
    [38,-128,40,21],[85,-88,36,11],[98,-40,21,18],[88,-22,20,8],
    [-40,4,10,8,5],[-34,-4,6,5,4],[-32,-9,4,3,3],[-34,-14,3,1.7],
    [-56,-16,8,13],[-60,-29,11,9],[-60,-41,8,5],
    [-9,-42,9,7,6],[-13,-36,5,4,4],[-17,-34,3.8,2],[-19,-32,1.75,.8],
    [4,-49,13,10],[37,-18,9,7,4],[38,-8,6,4,4],[36,-3,3,2],
  ])islet(x,z,r,h,n)
  b.setHaze(haze,0)
  // Detached sea stacks break up the cliff bases.
  for(const [x,z,r,h] of [
    [-26,-5,1.45,.95],[-27,-7,1.23,.78],[-26.2,-8,.65,.56],
    [-34,-21,1.6,1.2],[-4,-32,2.5,1.8],[-5,-30,1.2,.55],[-2,-31,1.45,.72],
  ])islet(x,z,r,h)
  // Clusters on the dry shelf beyond the reach of the swash.
  for(const [x,z,h] of [
    [-25,7,5.6],[-29,8,7.5],[-21,9,4.7],[25,8,6.8],[21,10,4.3],[32,11,6],
    [-12,14,6],[-15,13,4.7],[-8,16,7.5],[2,20,5],[6,22,6],[10,21,4.9],[18,17,5],
  ])palm(b,new V(x,.16*(z-6)-.07,z),h,rand()*6)
  const boat=b.vertexCount
  // Two triangular sails and a narrow dark hull.
  const p=(x:number,y:number,belly=0)=>new V(-32+x*.707+belly,y,-39-x*.707+belly)
  b.setHaze(haze,.115)
  b.rod(p(0,0),p(0,5.6),.051,0x30262a,.024,5)
  b.rod(p(-2.25,.26),p(2.25,.26),.18,0x43262c,.25)
  for(const side of [-1,1]) {
    const peak=side<0?5.4:4.85
    const foot=(u:number)=>p(side*(.12+u*1.94),.55+.25*u*u,.48*Math.sin(Math.PI*u))
    for(let i=0;i<8;i++){
      const color=new Color(side<0?0xfcebd0:0xe46c31).multiplyScalar(.63+.4*Math.sin(i*.51))
      b.tri(foot(i/8),p(side*.12,peak),foot((i+1)/8),color)
    }
  }
  b.rod(p(-2.35,.49),p(2.35,.49),.057,0xffd297)
  b.rod(p(-.45,.52),p(.43,.52),.22,0x333c41,.23)
  b.tri(p(0,5.6),p(.87,5.61),p(0,5.38),0xf2541b)
  b.mark(boat)
  return b.build()
}
