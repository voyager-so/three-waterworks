export type Site='sail'|'race'|'reef'|'sunset'|'tide'|'port'|'passage'|'beacon'
type Bank=[bearing:number,span:number,toe:number,rise:number,run:number]
const {abs,cos,sin,PI,floor,max,min,round}=Math

// Bearings from +X towards +Z. Leave a window below the light, and keep
// the near foot of every spur outside the navigable part of each chart.
function banks(site:Site,wide:boolean,detailed:boolean):Bank[]{
  switch(site){
    case 'sail':return [
      [3.57,2.96,231,54,90],[.33,3.25,267,49,124],
      [2.79,1.1,146,41,52],[.84,1.31,155,24,69],[-1.2,1.85,183,54,62],
    ]
    case 'tide':return [
      [-1.37,2.7,240,40,92],[-2.22,1.22,129,24,48],[-1.03,1.13,104,19,56],
      [-2.12,.61,72,11,27],[-.98,.8,69,12,29],
    ]
    case 'reef':
    case 'sunset':{
      const k=site==='reef'?.74:.56
      return [[-1.54,1.81,157,27*k,58],[-1.67,.64,122,12*k,24],[-2.48,.76,139,19*k,38],[-3.19,1.89,179,34*k,71],[.94,2.82,158,28*k,59],
        [-2.97,1.23,92,16*k,38],[-1.32,1.07,80,16*k,27],[1.94,1.64,83,14*k,35]]
    }
    case 'port':return [[-2.65,1.29,182,20,53],[-.84,1.48,225,24,72],
      [-2.32,.88,161,13,43],[-1.32,.67,188,16,38],[-2.64,.96,116,10,31],[-.56,1.45,113,19,37],[1.54,3.62,127,33,46]]
    case 'race':{
      const r=wide?230:136
      // End the distant spurs behind the near shelf on the low chase lap.
      const chase=detailed&&!wide
      return [[-.71,chase?2.66:2.84,r+118,49,116],[2.16,chase?2.69:2.97,r+86,45,93],
        [-1.35,chase?1.35:1.53,r,23,48],[1.02,3.91,r,26,64],[-2.91,chase?.48:.86,r-18,24,62]]
    }
    case 'beacon':return [
      [1.83,1.02,137,18,46],[1.88,.61,91,14,29],[3.39,.82,158,14,38],
    ]
    case 'passage':{
      const rows:Bank[]=[]
      for(const [a,span,h] of [[.73,.49,34],[-.9,.54,46],[1.78,.42,54],[-2.17,.28,28],[2.83,.39,38]]){
        rows.push([PI/2-a-.06,span*2,594,h*.89,104],[PI/2-a+.077,span*2,468,h*.49,64])
      }
      return rows
    }
  }
}

function sample(x:number,y:number){
  let v=Math.imul(x,13641541)^Math.imul(y,19248617)
  v=Math.imul(v^(v>>>16),0x7feb352d)
  v=Math.imul(v^(v>>>15),0x846ca68b)
  return ((v^(v>>>16))>>>0)/4294967296
}
const smooth=(x:number)=>x*x*(3-2*x)
const mix=(a:number,b:number,f:number)=>a+f*(b-a)
function noise(x:number,y:number){
  const u=floor(x),v=floor(y),a=smooth(x-u),b=smooth(y-v)
  return mix(mix(sample(u,v),sample(u+1,v),a),mix(sample(u,v+1),sample(u+1,v+1),a),b)
}

// Sweep a height field parallel to the key. Store the highest projected
// ridge in each cross-sun column. Work in metres, with a one-cell
// footprint to bridge samples on the steeper parts of the escarpment.
function ridgeLight(positions:Float32Array,direction:readonly number[]){
  const [sx,sy,sz]=direction,length=Math.hypot(sx,sz)
  const x=sx/length,z=sz/length
  const size=768
  const peaks=new Float32Array(size*size).fill(-1000)
  const visibility=new Float32Array(positions.length/3)
  function stamp(write:boolean){
    for(let i=0;i<positions.length;i+=3){
      const u=round(z*positions[i]-x*positions[i+2])+size/2
      const v=round(x*positions[i]+z*positions[i+2])+size/2
      const y=positions[i+1]-v*sy/length
      const k=u+size*v
      if(write){
        for(let j=k-1;j<=k+1;j++)peaks[j]=max(peaks[j],y)
      }else{
        const occluder=peaks[k+size*2]
        visibility[i/3]=smooth(min(1,max(0,(y-occluder+1.8)/2.1)))
      }
    }
  }
  stamp(true)
  for(let i=peaks.length-size-1;i>=0;i--)peaks[i]=max(peaks[i],peaks[i+size])
  stamp(false)
  return visibility
}

// A bent watershed. Warp the drainage divides before cutting branching
// gullies into the face. Carry runoff into the lowest adjacent cells on
// the next contour, then relax the incised profile into scree at the foot.
export function relief(site:Site,wide:boolean,detailed:boolean,direction:readonly number[]){
  const indices:number[]=[],shelter:number[]=[]
  const rows=banks(site,wide,detailed)
  const steep=detailed&&(site==='beacon'||site==='reef'||site==='sunset'||site==='port')
  const ny=site==='beacon'?26:steep?46:detailed?(site==='passage'?12:32):8
  const resolution=site==='beacon'?360:steep?736:detailed?378:96
  const positions=new Float32Array(3*(ny+1)*rows.reduce((sum,row)=>sum+round(resolution*row[1])+1,0))
  for(const [bearing,span,toe,rise,run] of rows){
    const start=shelter.length
    const nx=round(resolution*span)
    const stride=nx+1
    const h=new Float32Array(stride*(ny+1))
    const flow=new Float32Array(h.length).fill(1)
    const seed=toe*.034
    for(let i=0;i<=nx;i++){
      const u=i/nx,a=bearing+(u-.5)*span
      const shore=smooth(min(1,min(u,1-u)*6))
      const x=a*3.1+seed
      const spine=.43+.74*noise(x,seed)+.24*noise(3*x,.31*seed)
      // Leave the lower saddle beneath the sun open to the sea.
      const saddle=site==='sunset'?1-.78*Math.exp(-((a+2.29)**2)/.026):1
      const crag=steep?.32*(noise(x*6,seed)-.5)+.16*(noise(x*13,seed)-.5)
        +.089*(noise(x*33,seed)-.5)+.036*(noise(x*86,seed)-.5):0
      const bay=noise(x*2.4,seed+4.)
      for(let j=0;j<=ny;j++){
        const t=j/ny
        const warp=x+.28*noise(x*2,t*1.6)+.057*noise(x*8,t*4)
        let rib=0
        for(let k=1;k<=32;k*=2){
          const channel=noise(warp*k*2.6+t*.36,t*k*1.29+seed)
          rib+=(.44-abs(2*channel-1))/k
        }
        const base=t*(1.28-.28*t)*(spine+crag)
        // Fluted cliffs rise above sloping talus. A tilted seam
        // interrupts the gullies, especially on the seaward face.
        const seam=steep?.46*(smooth(min(1,max(0,3.7*t-.68+.46*sin(x*4.1)+.52*rib)))-t):0
        const r=toe+run*(t+.085*noise(3*x,t*3)+.31*(bay-.5)+.15*(noise(5*x,1.6*t)-.5)+.086*(noise(x*16,t*4)-.5))
        const elevation=base+seam*spine+(steep?.26+.32*t:.15+.21*t)*rib+.075*(noise(x*9,t*9)-.5)
        h[j*stride+i]=j===0?-4:rise*shore*saddle*elevation-1.3
        const offset=3*(start+j*stride+i)
        const az=a+.043*sin(x*2.1+t*3.1)+.012*sin(x*7+2*t)
        positions[offset]=r*cos(az)
        positions[offset+2]=r*sin(az)
        if(i&&j){
          const p=start+j*stride+i
          indices.push(p-stride-1,p-stride,p,p-stride-1,p,p-1)
        }
      }
    }
    for(let j=ny;j>1;j--)for(let i=1;i<nx;i++){
      const k=j*stride+i,b=k-stride
      const next=h[b-1]<h[b+1]?b-1:b+1
      const weight=1/(2+max(0,h[b]-h[next])*ny/rise)
      flow[b]+=flow[k]*weight
      flow[next]+=flow[k]*(1-weight)
    }
    for(let j=1;j<ny;j++)for(let i=1;i<nx;i++){
      const k=j*stride+i
      const incision=.014*rise*Math.log(flow[k])
      h[k]-=incision
      if(j<ny*.36)h[k]=mix(h[k],.5*(h[k-1]+h[k+1]),.34)
    }
    for(let j=0;j<=ny;j++)for(let i=0;i<=nx;i++){
      const k=j*stride+i
      positions[(start+k)*3+1]=h[k]
      let valley=0
      for(const step of [3,9,21]){
        const mean=.5*(h[k-min(i,step)]+h[k+min(nx-i,step)])
        valley+=max(0,(mean-h[k])/(step*toe*span/nx))
      }
      shelter.push(1/(1+valley*.58))
    }
  }
  const daylight=steep?ridgeLight(positions,direction):new Float32Array(shelter.length).fill(1)
  return {positions,daylight,shelter:new Float32Array(shelter),
    indices:positions.length/3>=65536?new Uint32Array(indices):new Uint16Array(indices)}
}

// Retain at most one immutable landscape, never the mesh or its material.
export type Relief=ReturnType<typeof relief>
let cached:{key:string,data:Relief}|undefined
export function hasLandscape(key:string){
  return cached?.key===key
}
export function remember(key:string,data:Relief){
  cached={key,data}
}
export function landscape(site:Site,wide:boolean,detailed:boolean,direction:readonly number[]){
  const key=site+'-'+wide+'-'+detailed
  if(cached?.key===key)return cached.data
  const data=relief(site,wide,detailed,direction)
  remember(key,data)
  return data
}

// Surf's six distant islands share one grid. Retain only the immutable
// position arrays and match the grid's float32 coordinates before sampling.
export const islandCache:{positions?:Float32Array[]}={}
export function islandPositions(noise:{noise(x:number,y:number,z:number):number}){
  const ranges=[[-486,-126,227,34,.42],[-697,-311,321,75,.28],[313,-95,178,28,2.9],[574,-240,251,51,2.8],[144,79,61,16,2.97],[268,103,139,33,2.84]]
  return ranges.map(([x,z,w,h,a])=>{
    const points=new Float32Array(401*25*3)
    for(let i=0;i<401*25;i++){
      const u=Math.fround((i%401)*(2/400)-1),v=Math.fround(1-floor(i/401)*(2/24))
      const l=w*u,r=h*v
      const crag=noise.noise(l*.019,r*.026,a)*.37+noise.noise(l*.062,r*.054,a)*.14+
        noise.noise(l*.182,r*.18,a)*.064+noise.noise(l*.63,r*.57,a)*.027
      const y=h*(.85-1.38*Math.abs(v)-.91*u*u+crag)-2
      points[i*3]=x+l*sin(a)+r*cos(a)
      points[i*3+1]=y
      points[i*3+2]=z+l*cos(a)-r*sin(a)
    }
    return points
  })
}

export const preparedBay:{grid?:ReturnType<typeof import('./bay-bed').bayGrid>}={}
