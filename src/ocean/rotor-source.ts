import { Vector4, type Vector2 } from 'three/webgpu'
import { uniform, wgsl } from 'three/tsl'
import { downwashFootprint, validatedRotor, type DownwashFootprint, type RotorState } from './downwash.js'

// East and north faces receive the gradient of the same smooth pressure
// potential. The continuity solve alone changes height, producing a trough
// under the rotor, an outward-moving front and rebound after shutdown.
// Keep shear, gust phase and entrainment in sync with sampleDownwash.
export const rotorForcing=wgsl(`fn rotorForcing(p:vec2f,dx:f32,box:vec4f,jet:vec4f,t:f32)->vec3f{
  let d=p-box.xy;
  let r2=dot(d,d);
  if(jet.x<=0. || r2>9.*box.z*box.z){return vec3f(0.);}
  let k=1.6/(box.z*box.z);
  let pressure=jet.y*exp(-k*r2);
  let neighbours=jet.y*exp(-k*(vec2f(r2)+dx*(2.*d+dx)));
  let force=(vec2f(pressure)-neighbours)/dx;
  let r=sqrt(r2);
  let n=d/max(.001,r);
  let axis=dot(n,jet.zw);
  let lobes=axis*(4.*axis*axis-3.);
  let luff=2.*n.x*n.y;
  let offset=(r-box.z)/box.w-.32*lobes-.18*luff;
  let pulse=sin(1.36*r-5.44*t+lobes+.6*luff);
  let speed=jet.x*exp(-.5*offset*offset)*smoothstep(.18,.64,r/box.z)*(.92+.18*pulse+.09*lobes);
  let shear=(n+.08*vec2f(-n.y,n.x))*(.008*1.225/(1025.*.9)*speed*speed);
  let foam=smoothstep(9.,23.,speed)*(.68+.32*pulse);
  return vec3f(force+shear,foam);
}`)

export class RotorSource {
  readonly bounds=uniform(new Vector4())
  readonly jet=uniform(new Vector4())
  private next:Required<RotorState>|null=null
  private previous:Required<RotorState>|null=null
  current:DownwashFootprint|null=null

  set(state:RotorState|null){
    this.next=state===null?null:validatedRotor(state)
    if(!this.next){
      this.previous=null
      this.current=null
    }
  }
  sample(back:number,time:number,origin?:Vector2){
    const a=this.previous,b=this.next
    if(!b){this.jet.value.set(0,0,0,0);return}
    let pose=b
    if(a&&back>0&&Math.hypot(a.x-b.x,a.z-b.z)<Math.max(4,b.radius)){
      const lerp=(k:keyof RotorState)=>b[k]+back*(a[k]-b[k])
      pose={x:lerp('x'),z:lerp('z'),vx:lerp('vx'),vz:lerp('vz'),
        height:lerp('height'),radius:lerp('radius'),intensity:lerp('intensity')}
    }
    const f=this.current=downwashFootprint(pose,time)
    const x=f.x-(origin?.x??0),z=f.z-(origin?.y??0)
    if(Math.max(Math.abs(x),Math.abs(z))>32+3*f.radius){
      this.jet.value.set(0,0,0,0)
      return
    }
    this.bounds.value.set(x,z,f.radius,f.width)
    this.jet.value.set(f.airSpeed,f.pressure,Math.cos(.62*time),Math.sin(.62*time))
  }
  finish(){this.previous=this.next}
}
