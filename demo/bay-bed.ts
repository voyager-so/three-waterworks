import {ImprovedNoise} from 'three/addons/math/ImprovedNoise.js'

// Seat the group on the end of the shelf, leaving the central
// channel open through the entire wave cycle.
export const reefX=-7.55

// A rounded footprint inside the crown of the scan at every tier. Its
// steep submerged walls split the incoming bore around both flanks.
export function boulderBed(x:number,z:number){
  const u=x-reefX,v=z-6.31
  return .34-1.35*((u/.94)**4+(v/.76)**4)-.08*u+.07*v
}

const noise=new ImprovedNoise()
export function beach(x:number,z:number){
  const u=z-9+.009*Math.min(900,x*x)+.72*Math.sin(.38*x)
  return u*(u<0?.149:.162)+.082*noise.noise(x*.35,z*.47,14)+.19*noise.noise(x*.12,z*.18,5)
}

// Faulted rock ribs run obliquely out of the left point.
export function bed(x:number,z:number){
  const sand=beach(x,z)
  const rib=x-z*.32+noise.noise(x*.22,z*.15,1)*.9
  const crag=1.1*noise.noise(rib*.62,z*.18,15)+.47*noise.noise(rib*1.2,z*.53,3)
    +.19*noise.noise(x*2.7,z*1.9,7)+.12*noise.noise(x*5,z*4,13)
  const point=5.46-.058*(x+24-z*.28)**2-.014*(z-6)**2+1.8*noise.noise(x*.17,z*.14,7)
  const far=7.51-.062*(x-28)**2-.018*(z-7)**2+2*noise.noise(x*.16,z*.14,12)
  // Ease the relief at the foot of the shelf. Narrow channels below
  // the cell spacing trap isolated wedges of water on the bank.
  const shelf=1.2-.082*(x+12-z*.27)**2-.05*(z-4)**2
  const ledge=shelf+crag*(.21+.79*Math.min(1,Math.max(0,shelf)))
  const rock=1.05-.23*(x-7-z*.21)**2-.13*(z+2)**2
  const spur=.46-.46*(x-9-z*.26)**2-.094*(z-1)**2
  const stack=.43-.73*(x-9-z*.32)**2-.21*(z-6)**2
  const toe=.12-.41*(x+9)**2-.27*(z-10)**2
  return Math.max(sand,boulderBed(x,z),ledge,Math.max(point,far,rock,spur,stack,toe)+crag)
}

// A low ridge closes the inland view from eye height. Stay on the
// dry side of the swash and blend into the existing rocky points.
export function dunes(x:number,z:number){
  if(z<=16)return bed(x,z)
  const crest=23+1.5*Math.sin(.47*x)
  const height=3.6+1.25*Math.cos(.37*x)+2.5*noise.noise(.17*x,.16*z,17)
  const rise=Math.max(0,1-((z-crest)/7)**2)*Math.min(1,(z-16)/3)
  return Math.max(bed(x,z),beach(x,z)+height*rise*rise)
}

// Use the same float rounding for the worker and synchronous fallback.
export function bayGrid(terrain=bed){
  const size=513
  const positions=new Float32Array(size*size*3),mask=new Float32Array(size*size*2)
  const length=Math.sqrt(.36*.36+.51*.51+.93*.93)
  const sun={x:.36*(1/length),y:.51*(1/length),z:-.93*(1/length)}
  function axis(i:number){
    const x=(i-256)/7
    return x+Math.sign(x)*.06*Math.max(0,Math.abs(x)-25)**3
  }
  for(let i=0;i<size*size;i++){
    const x=axis(i%size),z=axis(Math.floor(i/size)),h=terrain(x,z)
    positions[3*i]=x
    positions[3*i+1]=h
    positions[3*i+2]=z
    mask[2*i]=h-beach(x,z)
    mask[2*i+1]=1
  }
  // Sun visibility baked once in heightfield space.
  for(let i=0;i<size*size;i++){
    const x=i%size,z=Math.floor(i/size)
    for(let j=2;j<108;j+=2){
      const u=x+Math.round(j*sun.x),v=z+Math.round(j*sun.z)
      if(u<0||u>=size||v<0||v>=size)break
      const block=positions[3*(v*size+u)+1]-positions[3*i+1]-j*sun.y/7
      if(block>0)mask[2*i+1]=Math.min(mask[2*i+1],Math.max(0,1-block*13))
    }
  }
  return {positions,mask}
}
