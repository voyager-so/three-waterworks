import { Color, Vector3 as V } from 'three/webgpu'
import type { Batch } from './assets-geometry'

const {sin,cos,PI}=Math
const tau=2*PI
const cream=new Color(0xffcf95)

// Revolve a deformed profile. A single point at either pole closes a fan.
// Bake accessibility into the rings since the lagoon uses unlit transmission.
type Sample={p:V,c:Color}
function join(b:Batch,lo:Sample[],hi:Sample[]){
  const n=Math.max(lo.length,hi.length)
  for(let i=0;i<n;i++){
    const k=(i+1)%n
    const a=lo[i]??lo[0],d=hi[k]??hi[0]
    if(lo.length>1){
      b.vertex(a.p,a.c);b.vertex(lo[k].p,lo[k].c);b.vertex(d.p,d.c)
    }
    if(hi.length>1){
      b.vertex(a.p,a.c);b.vertex(d.p,d.c);b.vertex(hi[i].p,hi[i].c)
    }
  }
}

// Tilted, scalloped shelves with a rolled growing edge and a recessed cup.
export function plates(b:Batch,p:V,r:number,c:Color,count:number,phase:number){
  for(let j=0;j<count;j++){
    const a=phase+2.4*j,u=(j+1)/count
    const d=r*(.68+.12*sin(3*a)-.24*u)
    const x=p.x+d*cos(a)*.86,z=p.z+d*sin(a)*.86,y=p.y+r*(.09+.66*u)
    const hub=new V(x,y,z)
    const tone=c.clone().multiplyScalar(.47+.72*u)
    const rim=Array.from({length:15},(_,i)=>{
      const t=i*tau/15,l=d*(1+.18*sin(t*3+a)+.083*cos(t*7+phase))
      const wave=.27*cos(t-a)+.16*sin(t*3+a)+.075*cos(t*5)
      const q=new V(x+l*cos(t),y+d*(.18+wave),z+l*sin(t))
      const light=.9+.25*wave-.13*cos(t)-.1*sin(t)
      return {p:q,c:tone.clone().lerp(cream,.52).multiplyScalar(light)}
    })
    const lip=rim.map(({p:q},i)=>({
      p:hub.clone().lerp(q,.86+.043*sin(i*2.4+a)),
      c:tone.clone().multiplyScalar(.86+.32*cos(i*2.1+a)),
    }))
    const shade=tone.clone().multiplyScalar(.35)
    const underside=rim.map(({p:q})=>({p:q,c:shade}))
    join(b,[{p,c:c.clone().multiplyScalar(.11)}],underside)
    join(b,rim,lip)
    join(b,lip,[{p:hub,c:tone.clone().multiplyScalar(.34)}])
  }
}

// Sample a winding groove field on a dome. Narrow the spacing for the
// dive camera, where a colony can cover hundreds of pixels.
export function brain(b:Batch,p:V,r:number,c:Color,phase:number){
  const n=r>.52?52:24,m=r>.52?14:6
  let prev:Sample[]=[]
  for(let j=0;j<=m;j++){
    const f=j/m,w=cos(f*PI/2),h=sin(f*PI/2)
    const ring=Array.from({length:j===m?1:n},(_,i)=>{
      const a=tau*i/n+phase,x=w*cos(a),z=w*sin(a)
      const k=n*.235,u=k*x+phase,v=k*z+2*sin(4*x),t=k*h
      const ridge=sin(u)*cos(v)+sin(v)*cos(t)+sin(t)*cos(u)
      const fold=Math.min(1,Math.abs(ridge)*1.16)
      const d=r*(.83+.061*fold+.071*sin(x*4+z)+.055*cos(5*z))
      const light=(.21+.83*h-.22*x-.17*z)*(.21+.79*fold)
      return {p:new V(p.x+d*x,p.y+d*h-.15*r,p.z+d*z),
        c:c.clone().lerp(cream,.25*fold*h).multiplyScalar(Math.max(.06,light))}
    })
    if(j)join(b,prev,ring)
    prev=ring
  }
}

export function sponges(b:Batch,p:V,r:number,color:Color,rand:()=>number){
  for(let j=0;j<5;j++){
    const a=j*2.4,d=r*(.14+.11*j)
    const h=r*(.73+.54*rand()-.075*j),w=r*(.15+.071*rand())
    const tint=color.clone().multiplyScalar(.68+.54*rand())
    let prev:Sample[]=[]
    // Flared foot, swollen body, narrow collar, lip and shaded interior.
    for(const [u,width,light] of [[-.21,.83,.13],[.42,1.13,.66],[.87,.81,.89],[1,1,1.18],[.97,.68,.78],[.58,.49,.045]]){
      const ring=Array.from({length:10},(_,i)=>{
        const t=tau*i/10
        const radius=width*w*(1+.11*cos(3*t+a+u))
        const lean=d*(.57+.43*u)
        const y=h*u+w*u*(.26*sin(t+a)+.12*cos(3*t))
        const q=new V(p.x+lean*cos(a)+radius*cos(t),p.y+y,p.z+lean*sin(a)+radius*sin(t))
        const c=tint.clone().lerp(cream,u===1?.54:0).multiplyScalar(light*(.93+.15*cos(t-a)))
        return {p:q,c}
      })
      if(prev.length)join(b,prev,ring)
      prev=ring
    }
    join(b,prev,[{p:p.clone().add(new V(d*.72*cos(a),h*.32,d*.72*sin(a))),c:new Color(0x210e1c)}])
  }
}

// Open branch joints are buried in the parent. Close just the growing tip.
export function antler(b:Batch,p:V,q:V,r:number,c:Color,tip=false){
  const axis=q.clone().sub(p).normalize()
  const side=new V(axis.y,-axis.x,0).normalize()
  const up=axis.clone().cross(side)
  const section=(center:V,size:number,tint:Color)=>[side,up,side.clone().negate(),up.clone().negate()].map(normal=>({
    p:center.clone().addScaledVector(normal,size),
    c:tint.clone().multiplyScalar(.77+.28*normal.y-.19*normal.x-.15*normal.z),
  }))
  const end=section(q,r*.66,tip?c.clone().lerp(cream,.36):c)
  join(b,section(p,r,c.clone().multiplyScalar(tip?.64:.23)),end)
  if(tip)join(b,end,[{p:q.clone().addScaledVector(axis,r*1.21),c:cream}])
}
