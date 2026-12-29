import { BufferAttribute, BufferGeometry } from 'three/webgpu'
import { BREAKER_EXTENT, BREAKER_PERIOD, breakerClock, crestBand, lipColumn, profileAtPhase, type BreakerProfile } from './breaker-profile.js'

export const segments=BREAKER_EXTENT*2*24
// Each column starts with the shader state, then the 19 shared control
// points of six cubic arcs (z,y,dz/dx,dy/dx) in world metres.
// Two more vec4s per arc store cumulative chord lengths at eighths.
export const stride=32
export const steps=[12,34,4,4,48,22]
export const rows=1+steps.reduce((n,b)=>n+b,0)
export const bead=steps[0]+steps[1]+steps[2]

function measure(a:Float32Array,start:number){
  let j=start+80
  for(let i=start+4;i<start+76;i+=12){
    // Step each cubic in eighths using forward differences. Only the
    // chord vectors are needed. Their second differences are constant.
    const z=a[i],y=a[i+1],bz=a[i+4],by=a[i+5],cz=a[i+8],cy=a[i+9]
    const z3=(a[i+12]-3*cz+3*bz-z)/512,y3=(a[i+13]-3*cy+3*by-y)/512
    const z2=3*(cz-2*bz+z)/64,y2=3*(cy-2*by+y)/64
    let dz=3*(bz-z)/8+z2+z3,dy=3*(by-y)/8+y2+y3
    let ddz=2*z2+6*z3,ddy=2*y2+6*y3,length=0
    for(let k=0;k<8;k++){
      length+=Math.sqrt(dz*dz+dy*dy)
      a[j++]=length
      dz+=ddz;dy+=ddy
      ddz+=6*z3;ddy+=6*y3
    }
  }
}

/** Independent strips never connect across the seam of two cycles. */
export function stripGeometry(){
  const bands=rows-1
  const count=2*(segments+1)*(bands+1)
  const coords=new Float32Array(count*3)
  const indices=new Uint32Array(2*segments*bands*6)
  let index=0
  // Draw the inner face before the nearer edge.
  const outside=steps[0]+steps[1]+steps[2]+steps[3]
  const inside=bands-outside
  for(let sheet=0;sheet<2;sheet++)for(let i=0;i<=segments;i++){
    for(let band=0;band<rows;band++){
      const p=index++
      coords[p*3]=BREAKER_EXTENT*(i*2/segments-1)
      coords[p*3+1]=band
      coords[p*3+2]=i+sheet*(segments+1)
      if(i===segments||band===bands)continue
      const next=p+bands+1
      const slot=band<outside?segments*inside+i*outside+band:i*inside+band-outside
      let k=6*(sheet*segments*bands+slot)
      indices[k++]=p;indices[k++]=p+1;indices[k++]=next
      indices[k++]=next;indices[k++]=p+1;indices[k++]=next+1
    }
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new BufferAttribute(coords,3))
  g.setIndex(new BufferAttribute(indices,1))
  return g
}

function smooth(lo:number,hi:number,x:number){
  const a=Math.min(1,Math.max(0,(x-lo)/(hi-lo)))
  return a*a*(3-2*a)
}

/** The rounded bead turns through two quarter circles at full curl. Its
 * midpoint is exactly the spray source, even during partial overturning. */
export function profileColumn(a:Float32Array,i:number,x:number,s:BreakerProfile,time=0,lip=lipColumn(x)){
  const start=i
  const {z,height:h,phase:p,curl}=s
  a[i]=z;a[i+1]=h;a[i+2]=curl;a[i+3]=p
  const put=(u:number,y:number)=>{i+=4;a[i]=z+u;a[i+1]=y}
  const {tip,strike,width}=lip(s)
  const tx=tip.z-z,ty=tip.y
  const drain=smooth(strike-.004,strike+.064,p)
  const fold=smooth(.37,.56,p)*(1-smooth(.667,.714,p))
  const sink=smooth(strike-.012,strike+.026,p)
  const age=(p-.54)*BREAKER_PERIOD
  // The incident swell is coherent across the reef. Carry a broad
  // peak toward the shoulder, leaving short folds to the free jet.
  const peak=x-1.23*time
  const set=Math.cos(peak*Math.PI/26)
  const shoulder=crestBand(.31*x-.17*age)+.19*crestBand(1.7*x+.93*age)
  const heel=crestBand(.39*x+.46*time)+.37*crestBand(.91*x-.54*time)
  const trough=crestBand(.28*x-.48*time-.6)
  const roll=h*curl*(.098*shoulder+.93*set)
  // Smooth the transition from the intact shoulder to the lifted bead.
  const crown=h+.053*roll,minimum=ty+.149*h
  const gap=crown-minimum,rounding=.048*h
  const top=.5*(crown+minimum+Math.sqrt(gap*gap+rounding*rounding))
  const ridge=.063*roll+.064*h*shoulder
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
  const r=.5*width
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
  const ez=(.27-.303*fold+.046*fold*heel)*h+(1-fold)*drain*(tx+.11)
  const ey=(.62-.205*fold+.036*fold*heel)*h*(1-sink)-.19*sink
  const heelZ=.51-.42*fold+.47*drain,heelY=-.86+.78*drain
  const exit=.098*h+fold*(.052*h+.60*run)*(1-.88*sink)
  put(iz+exit*endZ,iy+exit*endY)
  const ceiling=h*(.16+(.402+.037*set)*fold)*(1-sink)+.09*drain
  put(ez-heelZ*ceiling,ey-heelY*ceiling)
  put(ez,ey)
  const foot=h*(.34-.12*drain)+.09*drain
  put(ez+heelZ*foot,ey+heelY*foot)
  put((.52+.08*trough)*h+drain*(tx+.63),.01-.29*sink+.086*trough)
  put(1.8+.72*h,-.48)

  // The spent jet folds under the advancing bore. Move the crest
  // shoreward as the air pocket closes, keeping the toe pinned at impact.
  const collapse=smooth(strike+.006,strike+.082,p)
  if(collapse)for(let j=i-72;j<=i;j+=4){
    const dy=a[j+1]-ty
    a[j]+=.24*dy*collapse
    a[j+1]-=.83*dy*collapse
  }
  measure(a,start)
}

const lips:ReturnType<typeof lipColumn>[]=[]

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
        profileColumn(a,j,x,profileAtPhase(x,phase),t,lips[i]??=lipColumn(x))
      }
    }
  }
  // Differentiation commutes with interpolation in the cubic basis.
  // Include the lip motion itself, not only the undisturbed crest slope.
  const rate=segments/(4*BREAKER_EXTENT)
  for(let sheet=0;sheet<(second?2:1);sheet++)for(let i=1;i<segments;i++){
    const j=size*(sheet*(segments+1)+i)
    if(a[j+1]===0){
      a.fill(0,j+4,j+size)
      continue
    }
    for(let k=j+4;k<j+80;k+=4){
      a[k+2]=(a[k+size]-a[k-size])*rate
      a[k+3]=(a[k+size+1]-a[k-size+1])*rate
    }
  }
  return second
}
