import { DataTexture, LinearFilter, RedFormat, UnsignedByteType, type Node } from 'three/webgpu'
import {bindLighting,type WaterLightingOptions} from './lighting.js'
import { positionWorld, texture, vec2, wgslFn } from 'three/tsl'

type Point={x:number,z:number}
export type WaterOutline=readonly Point[]
export type ContactShadeOptions={lighting:WaterLightingOptions}|{direction:readonly [number,number]}

/**
 * Rasterize convex floating footprints in the 64 m interaction patch.
 * Clear once, stamp all objects, then upload only once per displayed frame.
 * This visual layer does not block waves passing beneath floating objects.
 */
export function createContactMap({size=256}:{size?:number}={}){
  if(!Number.isInteger(size)||size<64||size>1024)throw RangeError('Invalid contact map resolution')
  const pixels=new Uint8Array(size*size)
  const map=new DataTexture(pixels,size,size,RedFormat,UnsignedByteType)
  map.magFilter=map.minFilter=LinearFilter
  map.name='Water contact occlusion'
  map.needsUpdate=true
  const scale=size/64
  let disposed=false
  function check(){if(disposed)throw Error('Contact map disposed')}
  function stamp(points:WaterOutline){
    check()
    if(points.length<3)throw RangeError('Expected a convex polygon')
    let minZ=32,maxZ=-32
    for(const p of points){
      if(!Number.isFinite(p.x)||!Number.isFinite(p.z))throw RangeError('Invalid contact point')
      minZ=Math.min(minZ,p.z)
      maxZ=Math.max(maxZ,p.z)
    }
    // Integrate horizontal coverage analytically, vertical coverage with
    // four subrows. Union is approximated by the largest area in a texel.
    const start=Math.max(0,Math.floor((minZ+32)*scale))
    const end=Math.min(size,Math.ceil((maxZ+32)*scale))
    for(let y=start;y<end;y++){
      let lo=size,hi=0
      for(let s=0;s<4;s++){
        const z=(y+(s+.5)*.25)/scale-32
        let left=size,right=0
        for(let j=0,k=points.length-1;j<points.length;k=j++){
          const a=points[k],b=points[j]
          if((a.z>z)===(b.z>z))continue
          const x=(a.x+(b.x-a.x)*(z-a.z)/(b.z-a.z)+32)*scale
          left=Math.min(left,x)
          right=Math.max(right,x)
        }
        edges[2*s]=left
        edges[2*s+1]=right
        lo=Math.min(left,lo)
        hi=Math.max(right,hi)
      }
      for(let x=Math.max(0,Math.floor(lo));x<Math.min(size,hi);x++){
        let area=0
        for(let s=0;s<8;s+=2)area+=Math.max(0,Math.min(x+1,edges[s+1])-Math.max(x,edges[s]))
        const index=y*size+x
        pixels[index]=Math.max(pixels[index],Math.round(area*63.75))
      }
    }
  }
  const edges=new Float64Array(8)
  function horizontal(options:ContactShadeOptions){
    if('lighting' in options){
      const source=bindLighting(options.lighting)?.sun
      if(!source)throw RangeError('Expected a shared sun')
      return source.xz.div(source.xz.length().max(.001))
    }
    const [x,z]=options.direction,length=Math.hypot(x,z)
    if(!Number.isFinite(length)||length===0)throw RangeError('Invalid horizontal light direction')
    return vec2(x/length,z/length)
  }
  /** Sample toward the key light for a soft projected shadow. Pass a shared
   * lighting object to move the shadow with the glint, or a fixed XZ pair. */
  function shade(color:Node<'vec3'>,options:ContactShadeOptions){
    check()
    const direction=horizontal(options).div(64)
    const uv=positionWorld.xz.div(64).add(.5)
    const source=texture(map)
    const local=source.sample(uv).r
    const near=source.sample(uv.add(direction.mul(.38))).r
    const far=source.sample(uv.add(direction.mul(.89))).r
    const fn=wgslFn(`fn contactShade(p:vec3f,c:vec3f,a:f32,b:f32,d:f32)->vec3f{
      let edge=1.-smoothstep(31.,32.,max(abs(p.x),abs(p.z)));
      let cover=max(a,.7*b+.3*d)*edge;
      return c*(1.-cover*vec3f(.76,.63,.51));
    }`)
    return fn(positionWorld,color,local,near,far) as Node<'vec3'>
  }
  return {
    map,stamp,shade,
    clear(){check();pixels.fill(0)},
    upload(){check();map.needsUpdate=true},
    dispose(){if(!disposed){disposed=true;map.dispose()}},
  }
}
