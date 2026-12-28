import type { Matrix4 } from 'three/webgpu'

export interface BowPose { x?:number; z?:number; vx:number; vz:number; heading:number; impact:number }
export const bowRate=30
// The longest mist arc is 1.62s. Include one interpolated guard row.
export const bowRows=52
const width=16
const maxAge=(bowRows-1)/bowRate
const clamp=(x:number,limit:number)=>Math.max(-limit,Math.min(limit,x))

/** A compact launch transform for each age. Fixed time samples stay put
 * as the boat turns, so airborne jets don't swivel around the current hull.
 * Four RGBA texels store translation, port, forward and kinematics. */
export function createBowHistory(){
  const data=new Float32Array(width*bowRows)
  const grid=new Float64Array(data.length)
  const current=new Float64Array(width),last=new Float64Array(width)
  let time=NaN,distance=0,until=-Infinity
  return {
    data,
    update(t:number,matrix:Matrix4,pose:BowPose){
      const {heading,vx,vz,impact}=pose
      const m=matrix.elements
      if(![t,heading,vx,vz,impact].every(Number.isFinite)||!m.every(Number.isFinite))
        throw RangeError('Invalid bow state')
      const dt=t-time
      const sin=Math.sin(heading),cos=Math.cos(heading)
      const speed=Math.max(0,sin*vx+cos*vz)
      const reset=!Number.isFinite(dt)||dt<0||dt>maxAge||
        Math.hypot(m[12]-last[0],m[14]-last[2])>2+Math.max(Math.hypot(vx,vz),Math.hypot(last[12],last[13]))*dt
      const yaw=reset?0:dt===0?last[15]:
        clamp(Math.atan2(sin*last[7]-cos*last[3],cos*last[7]+sin*last[3])/dt,2.5)
      for(let k=0;k<3;k++){
        current[k]=m[12+k]
        current[4+k]=m[k]
        current[8+k]=m[8+k]
      }
      current[3]=sin
      current[7]=cos
      current[11]=Math.min(1,Math.max(0,impact))
      current[12]=vx;current[13]=vz;current[14]=speed;current[15]=yaw
      const tick=Math.floor(t*bowRate),fraction=t*bowRate-tick
      if(reset){
        distance=0
        until=-Infinity
        // No pre-roll available after an absolute seek. Initialize a
        // constant-velocity track instead of a trail across the teleport.
        for(let i=0;i<bowRows;i++){
          const k=i*width
          grid.set(current,k)
          grid[k]-=(i+fraction)*vx/bowRate
          grid[k+2]-=(i+fraction)*vz/bowRate
        }
      }else if(dt>0){
        distance+=.5*(speed+last[14])*dt
        const n=tick-Math.floor(time*bowRate)
        if(n>0){
          grid.copyWithin(n*width,0)
          for(let i=0;i<n;i++){
            const a=((tick-i)/bowRate-time)/dt
            for(let j=0;j<width;j++)grid[i*width+j]=last[j]+a*(current[j]-last[j])
          }
        }
      }
      if(speed>.6)until=t+maxAge
      time=t
      last.set(current)
      const active=t<until
      if(active){
        data.set(current)
        for(let k=width;k<data.length;k++)data[k]=grid[k]+fraction*(grid[k-width]-grid[k])
      }
      return {active,speed,distance,slip:cos*vx-sin*vz,yaw}
    },
  }
}
