import {DataTexture, LinearFilter, RedFormat, Vector3, Vector4, type WebGPURenderer, type BufferGeometry, type Node} from 'three/webgpu'
import {texture, uniform, vec2, wgsl, wgslFn} from 'three/tsl'
import {SUN} from '../src/waves'
import {createRipples} from '../src/detail/ripples'
import {focusWGSL,rippleCaustics} from '../src/detail/caustics'

const sun=new Vector3(...SUN.reef).normalize()
const vertical=Math.sqrt(1.333**2-1+sun.y**2)
const dx=-sun.x/vertical,dz=-sun.z/vertical
const span=40

// The short-wave trace resolves the first metre. Below that, enlarge
// the same ray bundle (including receiver spacing) for an intermediate
// band of detail over the ocean projector.
export function diveFocus(ocean:(p:Node<'vec3'>)=>Node<'float'>){
  const ripples=createRipples({size:256,tile:2.56,windSpeed:5,direction:.7})
  const trace=rippleCaustics(ripples,uniform(sun),256)
  const blend=wgslFn(`fn diveFocus(h:f32,near:vec4f,mid:vec4f,far:f32)->f32{
    let shallow=focusAt(near,h);
    let detail=focusAt(mid,h/3.5);
    let deep=(.55+.45*far)*max(.24,1.45*detail-.45);
    return mix(shallow,deep,smoothstep(.75,1.55,h));
  }`,[wgsl(focusWGSL)])
  return {
    sample(p:Node<'vec3'>){
      const uv=p.xz.add(vec2(dx,dz).mul(p.y)).div(ripples.tile)
      return blend(p.y.negate(),texture(trace.map,uv),texture(trace.map,uv.div(3.5)),ocean(p)) as Node<'float'>
    },
    update(renderer:WebGPURenderer,t:number){
      ripples.update(renderer,t)
      trace.update(renderer)
    },
    dispose(){trace.dispose();ripples.dispose()},
  }
}

// Rasterize the stationary shelves once in the projector's sheared frame.
// Depth is vertical, covering the top ten metres at ~4 cm precision.
export function shelfShadow(size=768,hull=new Vector4(100,100,0,1)){
  const data=new Uint8Array(size*size)
  const map=new DataTexture(data,size,size,RedFormat)
  map.minFilter=map.magFilter=LinearFilter
  function bake(geometry:BufferGeometry){
    const p=geometry.attributes.position
    const scale=size/span
    const x=(i:number)=>(p.getX(i)+dx*p.getY(i))*scale+size*.5-.5
    const z=(i:number)=>(p.getZ(i)+dz*p.getY(i))*scale+size*.5-.5
    for(let i=0;i<p.count;i+=3){
      const ax=x(i),bx=x(i+1),cx=x(i+2),az=z(i),bz=z(i+1),cz=z(i+2)
      const area=(bx-ax)*(cz-az)-(cx-ax)*(bz-az)
      if(Math.abs(area)<1e-6)continue
      const right=Math.min(size-1,Math.max(ax,bx,cx)),end=Math.min(size-1,Math.max(az,bz,cz))
      for(let j=Math.max(0,Math.ceil(Math.min(az,bz,cz)));j<=end;j++){
        for(let k=Math.max(0,Math.ceil(Math.min(ax,bx,cx)));k<=right;k++){
          const u=((k-ax)*(cz-az)-(j-az)*(cx-ax))/area
          const v=((j-az)*(bx-ax)-(k-ax)*(bz-az))/area
          if(u<0||v<0||u+v>1)continue
          const h=p.getY(i)*(1-u-v)+p.getY(i+1)*u+p.getY(i+2)*v
          const index=j*size+k
          data[index]=Math.max(data[index],Math.min(255,255+h*25.5))
        }
      }
    }
    map.needsUpdate=true
  }
  const shade=wgslFn(`fn shelfLight(y:f32,blocker:f32,flux:f32,entry:vec2f,boat:vec4f)->f32{
    let visible=1.-smoothstep(.095,.34,blocker*10.-10.-y);
    let depth=max(0.,-y);
    let peak=max(0.,flux-1.45);
    let focus=mix(1.,flux-peak+peak/(1.+.34*peak),1.-smoothstep(4.,12.,depth));
    let d=entry-boat.xy;
    let r=length(d-boat.zw*clamp(dot(d,boat.zw)/dot(boat.zw,boat.zw),-1.,1.));
    let shade=smoothstep(.72-depth*.055,1.02+depth*.085,r);
    return shade*visible*focus*1.39;
  }`)
  return {
    map,bake,
    sample(p:Node<'vec3'>,flux:Node<'float'>){
      const entry=p.xz.add(vec2(dx,dz).mul(p.y))
      return shade(p.y,texture(map,entry.div(span).add(.5)).r,flux,entry,uniform(hull)) as Node<'float'>
    },
  }
}
