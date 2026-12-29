import { BufferAttribute, BufferGeometry } from 'three/webgpu'
import { BREAKER_EXTENT, BREAKER_PERIOD, breakerClock, crestBand, lipFromProfile, profileAtPhase, type BreakerProfile } from './breaker-profile.js'

export const segments=BREAKER_EXTENT*2*24
// Each column starts with the shader state, then the 19 shared control
// points of six cubic arcs (z,y,dz/dx,dy/dx) in world metres.
export const stride=20
const steps=[10,18,3,3,21,14]
const bounds=[0,.30,.478,.50,.522,.70,1]

/** Independent strips never connect across the seam of two cycles. */
export function stripGeometry(){
  const bands=steps.reduce((n,b)=>n+b,0)
  const count=2*(segments+1)*(bands+1)
  const coords=new Float32Array(count*3),arc=new Float32Array(count*2)
  const indices=new Uint32Array(2*segments*bands*6)
  let index=0
  // Draw the inner wall before the perforated lip. Otherwise the
  // lip can write depth first and reveal the sea through the wall.
  const outside=steps[0]+steps[1]+steps[2]+steps[3]
  const inside=bands-outside
  for(let sheet=0;sheet<2;sheet++)for(let i=0;i<=segments;i++){
    for(let j=0;j<steps.length;j++)for(let row=0;row<steps[j]+(j===steps.length-1?1:0);row++){
      const u=row/steps[j]
      const p=index++
      coords[p*3]=BREAKER_EXTENT*(i*2/segments-1)
      coords[p*3+1]=bounds[j]+(bounds[j+1]-bounds[j])*u
      coords[p*3+2]=stride*(i+sheet*(segments+1))
      arc[p*2]=1+j*3
      arc[p*2+1]=u
      if(i===segments||row===steps[j])continue
      const next=p+bands+1
      const band=p%(bands+1)
      const slot=band<outside?segments*inside+i*outside+band:i*inside+band-outside
      let k=6*(sheet*segments*bands+slot)
      indices[k++]=p;indices[k++]=p+1;indices[k++]=next
      indices[k++]=next;indices[k++]=p+1;indices[k++]=next+1
    }
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(coords,3))
  g.setAttribute('arc',new BufferAttribute(arc,2))
  g.setIndex(new BufferAttribute(indices,1))
  return g
}

function smooth(lo:number,hi:number,x:number){
  const a=Math.min(1,Math.max(0,(x-lo)/(hi-lo)))
  return a*a*(3-2*a)
}

/** The rounded bead turns through two quarter circles at full curl. Its
 * midpoint is exactly the spray source, even during partial overturning. */
export function profileColumn(a:Float32Array,i:number,x:number,s:BreakerProfile,time=0){
  const {z,height:h,phase:p,curl}=s
  a[i]=z;a[i+1]=h;a[i+2]=curl;a[i+3]=p
  const put=(u:number,y:number)=>{i+=4;a[i]=z+u;a[i+1]=y}
  const tip=lipFromProfile(s,x)
  const tx=tip.z-z,ty=tip.y
  const drain=smooth(.64,.714,p)
  const fold=smooth(.37,.56,p)*(1-smooth(.667,.714,p))
  const sink=smooth(.64,.676,p)
  const age=(p-.54)*BREAKER_PERIOD
  // The incident swell is coherent across the reef. Carry a broad
  // peak toward the shoulder, leaving short folds to the free jet.
  const peak=x-1.23*time
  const set=Math.cos(peak*Math.PI/26)
  const shoulder=crestBand(.31*x-.17*age)+.19*crestBand(1.7*x+.93*age)
  const roll=h*curl*(.098*shoulder+.93*set)
  // Smooth the transition from the intact shoulder to the lifted bead.
  const crown=h+.053*roll,minimum=ty+.149*h
  const top=.5*(crown+minimum+Math.hypot(crown-minimum,.048*h))
  const ridge=.063*roll
  put(-6,-.65)
  put(-3.3,-.07)
  put(ridge-.38*h,top)
  put(ridge,top)

  // Smoothly turn the outgoing sheet toward gravity during free fall.
  const plunge=smooth(.55,.65,p)
  const angle=.97+fold*(.05+.52*plunge)-.18*drain
  const turn=fold*Math.PI*.5
  const dirZ=Math.cos(angle),dirY=-Math.sin(angle)
  const midZ=Math.cos(angle+turn),midY=-Math.sin(angle+turn)
  const endZ=Math.cos(angle+2*turn),endY=-Math.sin(angle+2*turn)
  const r=h*(.025-.014*fold+.0029*fold*Math.sin(17*x-4*age))
  const bend=Math.tan(.5*turn),half=Math.cos(.5*turn)
  const arm=2*r/(3*half*(1+half))
  const oz=tx-r*(midZ-midY*bend),oy=ty-r*(midY+midZ*bend)
  const iz=tx+r*(midZ+midY*bend),iy=ty+r*(midY-midZ*bend)
  const run=Math.max(.012*h,top-oy)
  const drop=run*(.56+.26*fold)
  put(ridge+.63*(oz-ridge),top)
  put(oz-dirZ*drop,oy-dirY*drop)
  put(oz,oy)
  put(oz+arm*dirZ,oy+arm*dirY)
  put(tx-arm*midZ,ty-arm*midY)
  put(tx,ty)
  put(tx+arm*midZ,ty+arm*midY)
  put(iz-arm*endZ,iy-arm*endY)
  put(iz,iy)

  // Give the tube a high vaulted ceiling and rounded heel. On landing,
  // draw the inner wall under the pool before sending the spent bore on.
  const ez=(.27-.303*fold)*h+(1-fold)*drain*(tx+.11)
  const ey=(.62-.205*fold)*h*(1-sink)-.19*sink
  const heelZ=.51-.42*fold+.47*drain,heelY=-.86+.78*drain
  const exit=.098*h+fold*(.052*h+.60*run)*(1-.88*sink)
  put(iz+exit*endZ,iy+exit*endY)
  const ceiling=h*(.16+(.402+.037*set)*fold)*(1-sink)+.09*drain
  put(ez-heelZ*ceiling,ey-heelY*ceiling)
  put(ez,ey)
  const foot=h*(.34-.12*drain)+.09*drain
  put(ez+heelZ*foot,ey+heelY*foot)
  put(.52*h+drain*(tx+.63),.01-.29*sink)
  put(1.8+.72*h,-.48)

  // Lose the unsupported roof after contact. An affine compression
  // about the toe preserves the join tangents and every spray origin.
  const collapse=.79*smooth(.655,.735,p)
  if(collapse)for(let j=i-72;j<=i;j+=4)a[j+1]+=(ty-a[j+1])*collapse
}

export function writeStrips(a:Float32Array,t:number){
  let second=false
  const cycle=Math.floor(breakerClock(0,t))
  const size=4*stride
  for(let i=0;i<=segments;i++){
    const x=BREAKER_EXTENT*(i*2/segments-1)
    const local=breakerClock(x,t)-cycle
    for(let sheet=0;sheet<2;sheet++){
      const phase=sheet===0?local:local+(local<.5?1:-1)
      const j=size*(i+sheet*(segments+1))
      if(phase<=0||phase>=1){
        a.fill(0,j,j+size)
        a[j]=phase<=0?-7:5
        a[j+3]=phase<=0?0:1
      }else{
        if(sheet===1)second=true
        profileColumn(a,j,x,profileAtPhase(x,phase),t)
      }
    }
  }
  // Differentiation commutes with interpolation in the cubic basis.
  // Include the lip motion itself, not only the undisturbed crest slope.
  const rate=segments/(4*BREAKER_EXTENT)
  for(let sheet=0;sheet<2;sheet++)for(let i=1;i<segments;i++){
    const j=size*(sheet*(segments+1)+i)
    if(a[j+1]===0){
      a.fill(0,j+4,j+size)
      continue
    }
    for(let k=j+4;k<j+size;k+=4){
      a[k+2]=(a[k+size]-a[k-size])*rate
      a[k+3]=(a[k+size+1]-a[k-size+1])*rate
    }
  }
  return second
}
