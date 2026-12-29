import {Vector3,type Node,type Object3D} from 'three/webgpu'
import {cameraPosition,float,vec3,positionWorld,texture,uniform,vec4,wgslFn} from 'three/tsl'
import {createRipplePair} from '../src/detail/ripple-pair'
import {createRipples} from '../src/detail/ripples'
import type {WaterLamp} from '../src'
import {RippleLamp} from '../src/lighting'

// Closest point on the finite water-to-lamp segment in hull space.
// A softened ellipsoid covers the bilge and the edge of the deck.
const occlusion=wgslFn(`fn hullVisibility(p:vec3f,lamp:vec3f,frame:mat4x4f,radius:vec3f)->f32{
  let base=frame[3].xyz+frame[1].xyz*(radius.y*.35);
  let axes=transpose(mat3x3f(frame[0].xyz,frame[1].xyz,frame[2].xyz));
  let a=(axes*(p-base))/radius;
  let b=(axes*(lamp-p))/radius;
  let t=saturate(-dot(a,b)/max(.0001,dot(b,b)));
  return smoothstep(.87,1.13,length(a+t*b));
}`)

export function nightLights(lamps:WaterLamp[],hull:Object3D,radius:Vector3,
    shade?:(i:number,p:Node<'vec3'>,light:Node<'vec3'>)=>Node<'float'>,windSize?:256|512){
  const detail=windSize?createRipplePair(6,.95,windSize):createRipples({size:256,tile:3.2,windSpeed:6,direction:1.13})
  // Reconstitute the second moment expected by RippleLamp. Its legacy
  // single-tile gain must not amplify the integrated wind spectrum.
  const slopes=(()=>{
    if('slope' in detail)return texture(detail.slope,positionWorld.xz.div(detail.tile).add(.5/256))
    const band=detail.sample(positionWorld.xz)
    const slope=band.xy.div(1.34)
    return vec4(slope,0,band.z.div(1.34**2).add(slope.dot(slope)))
  })()
  const frame=uniform(hull.matrixWorld)
  const lights=lamps.map(({position,intensity},i)=>{
    const lamp=uniform(position)
    const visibility=occlusion(positionWorld,lamp,frame,uniform(radius)) as Node<'float'>
    return new RippleLamp(position,intensity,slopes,
      shade?visibility.mul(shade(i,positionWorld,lamp)):visibility)
  })
  return {lamps:lights,update:detail.update,dispose:detail.dispose}
}

// Reflect the actual window groups in the local facet. The vertical
// angular spread covers a much longer strip than the horizontal spread.
export function villageLight(points:Vector3[],normal:Node<'vec3'>){
  const glint=wgslFn(`fn villageLight(p:vec3f,eye:vec3f,n:vec3f,lamp:vec3f)->f32{
    let view=normalize(eye-p);
    let ray=reflect(-view,n);
    let light=normalize(lamp-p);
    let slip=ray.x*light.z-ray.z*light.x;
    let rough=.009+.021*abs(view.y);
    let f=vec2f(slip/rough,(light.y-ray.y)*7.6);
    let falloff=saturate(dot(light.xz,ray.xz))*smoothstep(.01,.08,light.y);
    return falloff*exp(-dot(f,f));
  }`)
  let sum:Node<'float'>=float(0)
  for(const point of points)sum=sum.add(glint(positionWorld,cameraPosition,normal,uniform(point)) as Node<'float'>)
  return sum.mul(vec3(.42,.139,.029))
}
