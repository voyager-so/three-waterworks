import { type WebGPURenderer,
  BufferAttribute, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshBasicNodeMaterial, type Node, type Scene,
} from 'three/webgpu'
import {bindLighting,environment,type WaterLightingOptions} from '../lighting.js'
import { attribute, cameraPosition, cameraWorldMatrix, positionGeometry, positionWorld, uv, varying, vec3, wgsl, wgslFn } from 'three/tsl'

const capacity=12
const lifetime=1.15
const tau=2*Math.PI

// Two connected profiles and a handful of billboards share a single
// instanced draw. The two profiles are parameterized by angle and height.
function profiles(){
  const xyz:number[]=[],st:number[]=[],indices:number[]=[]
  function rings(columns:number,rows:number,kind:number){
    const first=xyz.length/3
    for(let y=0;y<=rows;y++)for(let x=0;x<=columns;x++){
      const i=first+y*(columns+1)+x
      xyz.push(x*tau/columns,y/rows,kind)
      st.push(0,0)
      if(x&&y)indices.push(i-columns-2,i-columns-1,i,i-columns-2,i,i-1)
    }
  }
  rings(288,16,0)
  rings(28,28,1)
  for(let i=0;i<196;i++){
    const first=xyz.length/3
    for(let k=0;k<4;k++){
      xyz.push(i,0,2)
      st.push(k===1||k===2?1:-1,k>=2?1:-1)
    }
    indices.push(first,first+1,first+2,first,first+2,first+3)
  }
  const geometry=new InstancedBufferGeometry()
  geometry.setIndex(indices)
  geometry.setAttribute('position',new BufferAttribute(new Float32Array(xyz),3))
  geometry.setAttribute('uv',new BufferAttribute(new Float32Array(st),2))
  return geometry
}

const motion=wgsl(`
fn crownHash(id:f32)->vec4f{
  var q=fract(vec4f(id)*vec4f(.1031,.11369,.13787,.14987));
  q+=dot(q,q.wzxy+31.32);
  return fract((q.xxyz+q.yzzw)*q.zywx);
}
fn crownEdge(a:f32,s:f32)->vec3f{
  let k=15.*a+.78*sin(4.*a+s)+.57*cos(7.*a-2.*s)+.72*sin(3.*a);
  let v=saturate(.5+.5*cos(k));
  let finger=v*v*v*(.48+.28*sin(3.*a+s)+.17*cos(8.*a));
  let torn=.126*sin(5.*a+s)+.071*sin(11.*a-2.*s)+.094*cos(k)+.052*cos(24.*a-s)+.088*sin(2.*a+s);
  return vec3f(.63+torn+finger,.023*sin(8.*a+s)+.015*cos(19.*a)+.052*finger,finger);
}
fn crownJet(h:f32,t:f32,s:f32)->vec3f{
  let rise=max(0.,t-.185);
  let height=max(0.,rise*(3.35-4.905*rise));
  let lean=h*h*(.12+.034*sin(17.*t+s));
  return vec3f(lean*cos(s)+.013*h*sin(9.*h-11.*t),height*h,lean*sin(s)+.018*h*cos(12.*h+4.*t));
}`)
const project=wgslFn(`fn crownVertex(p:vec3f,corner:vec2f,slot:vec4f,cam:mat4x4f)->vec4f{
  // Length scales linearly with impulse here. Rescale time by sqrt(length)
  // to keep post-breakup acceleration equal to gravity at every strength.
  let scale=slot.w;
  let t=slot.y*inverseSqrt(scale);
  let s=6.283185*crownHash(slot.x+slot.z*5.482+17.4*scale).x;
  let center=vec3f(slot.x,0.,slot.z);
  let a=p.x+s;
  let h=p.y;
  let radial=vec2f(cos(a),sin(a));
  var local=vec3f(0.);
  var opacity=1.;
  if(p.z<.5){
    if(t>.445){return vec4f(center,0.);}
    let wave=crownEdge(a,s);
    let spread=t*(1.72-1.18*t)*(.99+.103*cos(3.*a+s)+.047*sin(7.*a-s));
    let lift=max(0.,t*(2.92-6.8*t));
    let fold=.016*sin(12.*h+4.*a+s-14.*t)*h+.008*sin(39.*a-4.*h);
    let curl=.015*smoothstep(.88,.972,h)*(1.-smoothstep(.972,1.,h));
    let r=.14+spread+.078*(1.-h)*(1.-h)+h*h*(.125+wave.y)+fold+curl;
    let angle=a+.029*h*sin(9.*a+s)+.038*h*h*cos(3.*a-s);
    let tip=wave.x*lift;
    let y=mix(-.087,tip,1.-pow(1.-h,1.28));
    local=vec3f(r*cos(angle),y,r*sin(angle));
    // Lower troughs open first as the sheet thins, leaving isolated fingers.
    let torn=smoothstep(.205,.366,t)*(1.-smoothstep(.32,.71,wave.x+.14*cos(11.*h+7.*a)));
    opacity=smoothstep(.0,.034,t)*(1.-smoothstep(.23+.114*wave.z,.432,t))*(1.-torn);
  }else if(p.z<1.5){
    if(t<.185||t>.868){return vec4f(center,0.);}
    let rise=t-.185;
    let neck=.014+.17*exp(-h*8.2)+.047*exp(-h*2.8);
    let bead=.027*exp(-pow(abs(h-.94)*16.,2.));
    let ripple=.91+.19*sin(21.*h-24.*t+s)+.11*sin(5.*a+8.*h+7.*t);
    let pinch=1.-.93*smoothstep(.31,.42,rise)*exp(-pow(abs(h-.805)*18.,2.));
    let r=(neck+bead)*ripple*pinch*(1.-smoothstep(.955,1.,h));
    local=crownJet(h,t,s)+vec3f(radial.x*r,-.092*(1.-h),radial.y*r);
    opacity=smoothstep(.18,.255,t)*(1.-smoothstep(.54,.86,t));
  }else{
    let id=p.x;
    let noise=crownHash(id+s+1.3);
    let fine=crownHash(id*7.45+s);
    var radius=.003+.0065*noise.w*noise.w;
    var dt=0.;
    var speed=0.;
    if(id<170.){
      let family=floor(id/11.);
      let angle=(family*6.283185+.68*(noise.x-.5))/15.;
      let slide=angle+.029*sin(9.*angle+s)+.038*cos(3.*angle-s);
      let v=vec2f(cos(slide),sin(slide));
      let edge=crownEdge(angle,s);
      let release=.046+fine.x*.163;
      dt=t-release;
      let base=.265+release*(1.72-1.18*release)*(.99+.103*cos(3.*angle+s)+.047*sin(7.*angle-s))+edge.y;
      let start=edge.x*release*(2.92-6.8*release);
      let fast=noise.y*noise.y;
      let lateral=.48+1.19*fast+.84*fine.w;
      speed=.57+2.34*fast+.94*edge.z;
      let r=base+dt*lateral;
      local=vec3f(r*v.x,start+dt*(speed-4.905*dt),r*v.y);
      if(id%11.<.5){radius=.008+.007*fine.z;}
    }else{
      let release=.319+noise.x*.22;
      dt=t-release;
      speed=.57+1.31*fine.y;
      local=crownJet(1.,release,s)+vec3f(.43*(fine.z-.5),speed-4.905*dt,.47*(fine.w-.5))*dt;
      radius*=1.38;
    }
    if(dt<0.||local.y<0.){return vec4f(center,0.);}
    let elongation=1.+.23*abs(speed-9.81*dt);
    local+=radius*(cam[0].xyz*corner.x+cam[1].xyz*corner.y*elongation);
    opacity=smoothstep(0.,.018,dt)*smoothstep(0.,.045,local.y);
  }
  return vec4f(center+local*scale,opacity);
}`,[motion])

const inputs='p:vec3f,eye:vec3f,q:vec3f,corner:vec2f,fade:f32,cam:mat4x4f'
const surface=`
  let view=normalize(eye-p);
  let dp=cross(dpdx(p),dpdy(p));
  var n=dp*inverseSqrt(max(dot(dp,dp),1e-16));
  n=select(-n,n,dot(n,view)>0.);
  var outline=0.;
  var alpha=fade;
  let bead=q.z>1.5;
  let d=length(corner);
  let edgeWidth=clamp(fwidth(d)*.54,.06,.42);
  if(bead){
    n=normalize(view*sqrt(max(0.,1.-d*d))+cam[0].xyz*corner.x+cam[1].xyz*corner.y);
    alpha*=1.-smoothstep(1.-edgeWidth,1.+edgeWidth,d);
    outline=smoothstep(.56,.86,d);
  }else{
    let grain=sin(q.x*33.-4.*q.y)+.4*sin(q.x*47.+9.*q.y);
    n=normalize(n+vec3f(.044*grain,.036*sin(18.*q.y+4.*q.x),.038*grain));
    outline=select(smoothstep(.919,.998,q.y),.13,q.z>.5);
    alpha*=smoothstep(-.012,.062,p.y);
  }
  let ray=reflect(-view,n);`
const reflected=wgslFn(`fn crownRay(${inputs})->vec3f{
  ${surface}
  return ray;
}`)
const shade=wgslFn(`fn crownLight(${inputs},sun:vec3f,key:vec3f,skyLight:vec3f,pool:vec3f)->vec4f{
  ${surface}
  let facing=abs(dot(n,view));
  let fresnel=.022+.978*pow(1.-saturate(facing),5.);
  let shade=vec3f(.041,.084,.078);
  let sky=vec3f(.84,.942,.895);
  let light=smoothstep(.15,.53,ray.y);
  let lens=smoothstep(.15,.86,.5+.5*sin(12.*ray.x+5.*ray.z+2.*ray.y));
  let radiance=select(mix(mix(pool,shade,smoothstep(-.64,-.1,ray.y)),sky,light*(.3+.7*lens)),skyLight,skyLight.x>=0.);
  let transmitted=mix(vec3f(.045,.32,.312),vec3f(.53,.82,.754),.5+.5*ray.z);
  let glint=pow(saturate(dot(ray,sun)),66.);
  let spec=key*glint;
  var color=mix(transmitted,radiance,.44+.54*fresnel)+spec;
  color=mix(color,sky,.42*outline);
  alpha*=saturate(.39+.46*fresnel+.41*outline+.34*light+glint);
  if(bead){
    let focus=1.-smoothstep(.08,.47,length(corner-vec2f(-.22,.42)));
    color=mix(radiance,sky,focus)+spec+vec3f(.032,.072,.068);
    alpha*=1.42;
  }
  return vec4f(color,saturate(alpha));
}`)

/** Tap splashes for still water at y=0. Twelve retained impacts can be
 * scrubbed deterministically. Repeated taps overwrite the oldest slots. */
export function createCrowns(scene:Scene,{lighting}:{lighting?:WaterLightingOptions}={}){
  const geometry=profiles()
  const slots=new InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(DynamicDrawUsage)
  geometry.setAttribute('impact',slots)
  geometry.instanceCount=0
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide})
  material.forceSinglePass=true
  const projected=project(positionGeometry,uv(),attribute('impact','vec4'),cameraWorldMatrix) as Node<'vec4'>
  material.positionNode=projected.xyz
  const live=bindLighting(lighting),sky=environment(lighting)
  const pixel={p:positionWorld,eye:cameraPosition,q:varying(positionGeometry),corner:uv(),fade:varying(projected.w),cam:cameraWorldMatrix}
  const color=shade({...pixel,sun:live?.sun??vec3(-.42,.86,-.29).normalize(),
    key:live?.key?.rgb.mul(3.4)??vec3(3.4,2.96,2.42),pool:live?.deep??vec3(.022,.178,.173),
    skyLight:sky?sky(reflected(pixel) as Node<'vec3'>):vec3(-1)}) as Node<'vec4'>
  material.colorNode=color.xyz
  material.opacityNode=color.w
  const mesh=new Mesh(geometry,material)
  mesh.name='Tap crowns'
  mesh.visible=false
  mesh.frustumCulled=false
  mesh.renderOrder=4
  scene.add(mesh)
  const impacts=new Float64Array(capacity*4)
  let cursor=0,count=0,time=0,disposed=false
  return {
    mesh,
    get time(){return time},
    splash(x:number,z:number,time:number,strength=1){
      if(disposed)throw Error('Crowns disposed')
      if(![x,z,time,strength].every(Number.isFinite)||strength<1e-8)return
      const i=cursor*4
      impacts[i]=x
      impacts[i+1]=time
      impacts[i+2]=z
      impacts[i+3]=Math.min(1.6,Math.sqrt(strength))
      cursor=(cursor+1)%capacity
      count=Math.min(capacity,count+1)
    },
    update(_renderer:WebGPURenderer,t:number,{enabled=true}:{enabled?:boolean}={}){
      if(disposed)throw Error('Crowns disposed')
      if(!Number.isFinite(t))throw RangeError('Invalid crown time')
      time=t
      let active=0
      if(enabled)for(let j=0;j<count;j++){
        const i=((cursor+capacity-count+j)%capacity)*4
        const age=time-impacts[i+1]
        if(age>=0&&age<lifetime*Math.sqrt(impacts[i+3])){
          slots.setXYZW(active++,impacts[i],age,impacts[i+2],impacts[i+3])
        }
      }
      if(active)slots.needsUpdate=true
      geometry.instanceCount=active
      mesh.visible=active>0
    },
    dispose(){
      if(disposed)return
      disposed=true
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
    },
  }
}
