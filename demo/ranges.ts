import {coveSun} from './tidal-bed'
import {
  BufferGeometry, DoubleSide, Float32BufferAttribute, Mesh, MeshBasicNodeMaterial, Vector3,
  type Node, type Object3D,
} from 'three/webgpu'
import {attribute,cameraPosition,normalLocal,positionGeometry,positionWorld,texture3D,vec3,wgslFn} from 'three/tsl'
import {noiseVolume} from '../src/noise-volume'
import {SUN} from '../src/waves'

type Site='sail'|'race'|'reef'|'sunset'|'tide'|'port'|'passage'|'beacon'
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
function ridgeLight(positions:Float32Array,site:Site){
  const [sx,sy,sz]=directions[site],length=Math.hypot(sx,sz)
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
function relief(site:Site,wide:boolean,detailed:boolean){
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
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(positions,3))
  g.setAttribute('shelter',new Float32BufferAttribute(shelter,1))
  const daylight=steep?ridgeLight(positions,site):new Float32Array(shelter.length).fill(1)
  g.setAttribute('daylight',new Float32BufferAttribute(daylight,1))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

const light=wgslFn(`fn reliefLight(q:vec3f,p:vec3f,eye:vec3f,normal:vec3f,shelter:f32,daylight:f32,
    sun:vec3f,key:vec3f,air:vec3f,atmos:vec3f,field:texture_3d<f32>,smp:sampler)->vec3f{
  let d=length(p-eye);
  let view=(p-eye)/max(.1,d);
  let footprint=length(fwidth(p));
  let dip=vec3f(q.x,q.y+.14*q.x-.19*q.z,q.z);
  let fold=textureSampleLevel(field,smp,.012*dip,0.);
  let strata=textureSampleLevel(field,smp,dip*vec3f(.065,.21,.079)+.19*fold.rgb,0.);
  let grit=textureSampleLevel(field,smp,dip*.31+.094*strata.rgb,0.);
  let detail=1.-smoothstep(.11,.53,footprint);
  let broken=.74*(strata.rgb-vec3f(.5,.5,.68))+.51*detail*(grit.gbr-vec3f(.5,.68,.5));
  let n=normalize(normal+broken);
  let cover=smoothstep(.26,.71,n.y+.75*(fold.g-.5)+.86*(strata.r-.5))*atmos.y*smoothstep(.5,4.,p.y);
  let stone=vec3f(.158,.147,.126)*(.52+.8*fold.r);
  let leaves=mix(vec3f(.023,.046,.031),vec3f(.118,.13,.039),smoothstep(.25,.69,fold.a));
  let base=mix(stone,leaves,cover)*(.43+.79*strata.b+.23*detail*(grit.b-.5));
  let ambient=vec3f(.33,.5,.83)*(.43+.57*n.y)*shelter*atmos.z;
  let lit=key*daylight*max(0.,dot(n,sun))*smoothstep(.18,.78,shelter);
  let rock=base*(ambient+lit)*mix(.54,1.,smoothstep(.0,1.73,p.y));
  let low=exp(-.099*max(p.y,0.));
  let forward=pow(saturate(dot(view,sun)),9.);
  let tau=d*atmos.x*(.71+.57*low+.21*forward)+.095*low;
  let mist=air*(.59+.37*low)+key*.093*forward;
  return mix(rock,mist,1.-exp(-tau));
}`)

// Extinction per metre, vegetation coverage and diffuse skylight.
const grades={
  race:[[.004,.92,1.06],[2.5,1.42,.64],[.36,.42,.53]],
  sunset:[[.0034,1,.92],[2.53,1.22,.49],[.61,.283,.186]],
  sail:[[.0033,1,1.1],[2.13,1.76,1.28],[.53,.692,.818]],
  reef:[[.0029,1,1.26],[2.72,2.51,2.26],[.42,.702,.85]],
  tide:[[.004,.68,1.03],[1.87,1.28,.71],[.76,.61,.56]],
  port:[[.0025,.93,.36],[.48,.64,.89],[.061,.099,.171]],
  beacon:[[.006,.35,.61],[.35,.43,.51],[.22,.28,.35]],
  passage:[[.0013,.64,.52],[1,1,1],[1,1,1]],
} as const
const directions={sail:[-.6,.42,-.48],port:[-.207,.114,-.978],tide:coveSun,
  race:SUN.sunset,reef:SUN.reef,sunset:SUN.sunset,passage:SUN.storm,beacon:[-.6,.32,-.73]} as const

// Roofline lights follow the contour just above high water. Space
// windows in metres along the circumference of the harbour, fading
// the smaller lights into a wider pool when they become subpixel.
const village=wgslFn(`fn village(p:vec3f)->vec3f{
  let a=atan2(p.x,-p.z);
  let band=sin(a*29.)+.56*sin(a*59.+.8)+.31*sin(a*137.);
  let street=vec2f(a*170.,p.y-2.4-.58*band)/vec2f(1.84,1.);
  let cell=floor(street);
  let hash=fract(vec3f(cell.xyx)*vec3f(.1211,.1933,.3141));
  let v=hash+dot(hash,hash.yzx+24.7);
  let rng=fract((v.xxy+v.yzz)*v.zyx);
  let near=length(p.xz);
  let coast=smoothstep(.48,1.37,band+.9*rng.x)*(1.-smoothstep(.48,2.3,abs(street.y)));
  let q=(fract(street)-.5+(rng.yz-.5)*.52)*vec2f(1.84,1.);
  let power=dot(q,q);
  let light=exp(-power*111.)+.12*exp(-power*15.);
  let color=mix(vec3f(1.,.395,.113),vec3f(.55,.76,1.),smoothstep(.77,.88,rng.y));
  return light*color*coast*(.07+1.8*pow(rng.z,3.))*exp(-near*.003);
}`)

export function createRanges(site:Site,wide=false,weather?:{sun:Node,key:Node,air:Node},detailed=true){
  const geometry=relief(site,wide,detailed)
  const material=new MeshBasicNodeMaterial({side:DoubleSide,fog:false})
  const volume=noiseVolume(),field=texture3D(volume)
  const [atmos,key,air]=grades[site]
  material.colorNode=light({q:positionGeometry,p:positionWorld,eye:cameraPosition,
    normal:normalLocal,daylight:attribute('daylight','float'),shelter:attribute('shelter','float'),field,smp:field,
    atmos:vec3(...atmos),sun:weather?.sun??vec3(new Vector3(...directions[site]).normalize()),
    key:weather?.key??vec3(...key),air:weather?.air??vec3(...air)}) as Node<'vec3'>
  if(site==='port'&&detailed)material.colorNode=material.colorNode.add(village(positionWorld) as Node<'vec3'>)
  material.addEventListener('dispose',()=>volume.dispose())
  const mesh=new Mesh(geometry,material)
  mesh.name='Distant headlands'
  return mesh
}

export function addRanges(parent:Object3D,site:Site,wide=false,detailed=true){
  const mesh=createRanges(site,wide,undefined,detailed)
  parent.add(mesh)
  return ()=>{
    mesh.removeFromParent()
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
}
