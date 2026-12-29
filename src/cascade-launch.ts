import { StorageBufferAttribute, type Node } from 'three/webgpu'
import { mix, storage, uint } from 'three/tsl'
import type { CascadeSettings } from './cascade-config.js'

export const bins=128, hz=60

function hash(x:number,y:number){
  let h=Math.imul(x,0x9e3779b1)^Math.imul(y,0x85ebca77)
  h=Math.imul(h^(h>>>16),0x7feb352d)
  h=Math.imul(h^(h>>>15),0x846ca68b)
  return ((h^(h>>>16))>>>0)/4294967296-.5
}

const smooth=(x:number)=>x*x*(3-2*x)
function noise(x:number,t:number){
  const i=Math.floor(x),j=Math.floor(t),u=smooth(x-i),v=smooth(t-j)
  return (1-v)*((1-u)*hash(i,j)+u*hash(i+1,j))+v*((1-u)*hash(i,j+1)+u*hash(i+1,j+1))
}

// Each bin carries (vx,vy,vz,relative flux) and (surface height above
// the lip, air, cross-stream velocity gradient, downstream gradient).
// The velocity is tangent to the feeder exit. Both gradients are in 1/s.
export function launchRow(a:Float32Array,start:number,tick:number,config:CascadeSettings,flow:number){
  const {width,speed,height}=config
  const t=tick/hz,dx=width/(bins-1)
  let total=0
  for(let i=0;i<bins;i++){
    const k=start+i*8,x=(i+.5-bins/2)*dx
    const bend=noise(1.09*x+17,2.87*t)
    const drift=noise(2.14*x,4.23*t+8)
    const eddy=noise(.88*x-.29*bend,2.66*t+.41*drift)
    // The centre of a surge crosses first. Its shoulders leave later,
    // shearing into narrowing tails as the leading edge accelerates.
    const phase=t-.17*Math.abs(bend)-.064*drift
    const surge=noise(1.71*x+.51*eddy,5.32*phase+37)
    const curl=noise(3.43*x+.66*surge,8.71*phase)
    const ripple=noise(x*8.9,13*t)
    const edge=Math.max(0,Math.abs(x/width)*9-3.5)
    const q=Math.max(.07,1+1.95*eddy+1.71*surge+1.04*curl+.28*ripple)*(1-.59*edge)
    a[k]=(.56*bend+.24*drift+.14*edge*Math.sign(x))*Math.min(1,width*.2)
    a[k+1]=(.69*drift+.39*eddy+.19*curl)*Math.min(1,Math.sqrt(height)*.5)
    a[k+2]=speed*(1+.21*eddy+.17*bend+.09*surge+.045*curl-.07*edge)
    a[k+3]=q
    a[k+5]=.42+.43*curl+.34*drift+.21*ripple+.18*edge
    total+=q
  }
  // Normalize before any local interruption. One unit of discharge
  // corresponds to a 0.18 m deep stream flowing at the configured speed.
  for(let i=0;i<bins;i++){
    const k=start+i*8,l=i===0?k:k-8,r=i===bins-1?k:k+8
    const q=a[k+3]*bins*flow/total
    a[k+3]=q
    a[k+4]=(.08*flow+.10*q)*Math.min(1,height)
    a[k+6]=(a[r]-a[l])/(2*dx)
    a[k+7]=(a[r+2]-a[l+2])/(2*dx)
  }
}

// Index by absolute birth tick, including negative pre-roll. Only upload
// new rows. A backwards seek reconstructs the stream at the supplied flow.
export function launchStream(config:CascadeSettings,upstream=false){
  const flight=Math.sqrt(2*config.height/9.81)
  const rows=upstream?32:Math.min(4096,Math.max(120,Math.ceil(flight*hz*1.22)+8))
  const buffer=new StorageBufferAttribute(rows*bins*2,4)
  const data=storage(buffer,'vec4').toReadOnly()
  let last=NaN,previous=NaN
  function update(t:number,flow:number){
    const tick=Math.floor(t*hz+1e-7)
    const end=tick+(upstream?rows-1:1)
    if(last===end&&flow===previous)return
    const reset=!(end>=last&&end<last+rows)||upstream&&previous!==flow
    const first=reset?end-rows+1:Math.min(last+1,end-(previous!==flow?1:0))
    for(let row=0;row<=end-first;row++){
      const j=first+row
      const offset=((j%rows+rows)%rows)*bins*8
      launchRow(buffer.array as Float32Array,offset,j,config,flow)
      buffer.addUpdateRange(offset,bins*8)
    }
    buffer.needsUpdate=true
    last=end
    previous=flow
  }
  function index(tick:Node<'float'>,bin:Node<'float'>){
    return uint(tick.div(rows).fract().mul(rows).round().mod(rows).mul(bins).add(bin)).mul(uint(2))
  }
  function sample(tick:Node<'float'>,bin:Node<'float'>){
    const a=index(tick.floor(),bin),b=index(tick.floor().add(1),bin)
    return {
      velocity:mix(data.element(a),data.element(b),tick.fract()),
      surface:mix(data.element(a.add(uint(1))),data.element(b.add(uint(1))),tick.fract()),
    }
  }
  update(0,config.discharge)
  return {buffer,rows,update,index,sample,dispose(){buffer.dispose()}}
}
export type LaunchStream=ReturnType<typeof launchStream>
