import {BufferAttribute,DoubleSide,Mesh,MeshBasicNodeMaterial,type Node,type Scene,type Texture} from 'three/webgpu'
import {attribute,cameraPosition,normalWorld,positionWorld,texture,uv,varying,wgslFn} from 'three/tsl'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import type {createCoast} from '../src'
import {loadBayRocks} from './materials/bay-maps'
import {shape} from './materials/bay-rock'

// Seat the group on the end of the shelf, leaving the central
// channel open through the entire wave cycle.
export const reefX=-7.55

// A rounded footprint inside the crown of the scan at every tier. Its
// steep submerged walls split the incoming bore around both flanks.
export function boulderBed(x:number,z:number){
  const u=x-reefX,v=z-6.31
  return .34-1.35*((u/.94)**4+(v/.76)**4)-.08*u+.07*v
}

const rockLight=wgslFn(`fn shingleRock(p:vec3f,eye:vec3f,n:vec3f,st:vec2f,wet:f32,depth:f32,air:f32,stage:f32,t:f32,sun:vec3f,
    color:texture_2d<f32>,linear:sampler,normalMap:texture_2d<f32>,noise:texture_2d<f32>,smp:sampler,detail:f32)->vec3f{
  let mineral=textureSample(color,linear,st).rgb;
  let relief=textureSample(normalMap,linear,st).xy*2.-1.;
  let a=cross(dpdy(p),n);
  let b=cross(n,dpdx(p));
  let u=a*dpdx(st.x)+b*dpdy(st.x);
  let v=a*dpdx(st.y)+b*dpdy(st.y);
  let norm=inverseSqrt(max(1.e-16,max(dot(u,u),dot(v,v))));
  let facing=normalize(n+detail*norm*(v*relief.y-u*relief.x));
  let mask=textureSample(noise,smp,p.xz*.93+.31*p.y).rg;
  let band=p.y+.15*(mask.g-.5)+.15*(mineral.g-.16);
  let height=p.y-stage;
  let contact=(1.-smoothstep(.035,.17,height+.094*(mask.x-.5)))*detail;
  let soak=max(smoothstep(.02,.93,wet),max(contact,1.-smoothstep(.055,.49,band)));
  let view=normalize(eye-p);
  let r=reflect(-view,facing);
  let direct=saturate(dot(facing,sun));
  let bounce=vec3f(.44,.53,.58)*(.85+.15*facing.y);
  let spec=vec3f(1.53,1.32,1.02)*pow(saturate(dot(r,sun)),176.);
  let f=.024+.62*pow(1.-saturate(dot(view,facing)),5.);
  let sky=vec3f(.43,.57,.64)*smoothstep(-.07,.39,r.y);
  let shine=soak*(1.-smoothstep(.008,.061,depth))*(.22+.78*detail);
  let bed=mineral*(1.69-.86*soak)*(bounce+vec3f(2.02,1.81,1.49)*direct);
  // The runoff channels stay fixed on steep faces. The bubbles travel
  // down them, fading with the local depth and the last deposited air.
  let grooves=textureSample(noise,smp,p.xz*1.76+.08*mask).rg;
  let drops=textureSample(noise,smp,p.xz*4.6+vec2f(1.,.63)*(p.y*3.7+t*2.64)).rgb;
  let runoff=smoothstep(.51,.71,grooves.x+.35*(drops.r-.5))*(1.-smoothstep(.41,.96,n.y));
  let draining=detail*smoothstep(.009,.29,air)*max(contact,.76*smoothstep(.49,.99,wet))*
    smoothstep(-.1,.04,height)*(1.-smoothstep(.09,.43,height));
  let strands=saturate(runoff+.57*contact)*draining*smoothstep(.29,.72,drops.g+.28*drops.b);
  let lit=bed+shine*(f*sky+spec)+vec3f(.014,.023,.024)*soak;
  return mix(lit,vec3f(.51,.62,.64)+.57*direct,strands);
}`)

export function bayReef(scene:Scene,coast:ReturnType<typeof createCoast>,tile:Texture,time:Node<'float'>,bed:(x:number,z:number)=>number){
  return loadBayRocks((source,maps,ledge)=>{
    const noise=texture(tile)
    const inputs={p:positionWorld,eye:cameraPosition,n:normalWorld,st:uv(),t:time,sun:coast.sun,noise,smp:noise,
      wet:varying(coast.wetnessAt(positionWorld.xz)),
      depth:varying(coast.depthAt(positionWorld.xz)),normalMap:texture(maps[1])}
    // Keep the scan proportions and bury the loose apron. Sampling the
    // rough height of each vertex independently shears vertical strata.
    const boulders=[[reefX,6.31,.68,1.03,1.68,.55],[reefX-.3,6.72,.47,.59,-.83,.44],
      [reefX+.42,6.48,.39,.49,.19,.38],[6.58,-2,1.95,1.61,-.86,.41],
      [10.7,6,1.18,1.31,.47,.44]].map(([x,z,w,h,a,bury])=>{
      const part=shape(source.rock,p=>{
        const u=p.x+.18,v=p.z+.19
        const tilt=x<0?-.21*u+.13*v:-.17*u-.11*v
        p.set(x+w*(Math.cos(a)*u+Math.sin(a)*v),h*(p.y+tilt)-bury,z+w*(Math.cos(a)*v-Math.sin(a)*u))
      })
      // Read stage on the wet side. A sample inside the rock would
      // follow its top instead of the moving run-up against the wall.
      const p=part.attributes.position
      const probe=new BufferAttribute(new Float32Array(p.count*3),3)
      for(let i=0;i<p.count;i++){
        const u=p.getX(i)-x,v=p.getZ(i)-z
        const k=Math.max(1,1.51*w/Math.max(.01,Math.hypot(u,v)))
        const px=x+u*k,pz=z+v*k
        probe.setXYZ(i,px,bed(px,pz),pz)
      }
      part.setAttribute('bankProbe',probe)
      return part
    })
    const stone=mergeGeometries(boulders)
    const faces=[[16.86,3.11,.63,.64,.39],[20.9,-5.15,.68,.85,1.41]].map(([x,z,s,h,a])=>shape(ledge,p=>{
      const u=x+s*(p.x*Math.cos(a)+p.z*Math.sin(a)),v=z+s*(p.z*Math.cos(a)-p.x*Math.sin(a))
      const apron=Math.max(0,Math.abs(p.x)-6.5,Math.abs(p.z)-9.5)
      p.set(u,.48*(u-x)+.06*(v-z)+h*(p.y-.27)-apron*.63,v)
    }))
    const reef=mergeGeometries(faces)
    for(const geometry of [...faces,...boulders,ledge,...Object.values(source)])geometry?.dispose()
    const rocks=[stone,reef].map((geometry,i)=>{
      geometry.computeVertexNormals()
      const material=new MeshBasicNodeMaterial({side:DoubleSide})
      const color=texture(maps[2*i])
      const edge=i===0?attribute('bankProbe','vec3'):positionWorld
      const stage=varying(coast.depthAt(edge.xz).add(edge.y))
      const air=varying(coast.residueAt(edge.xz))
      material.colorNode=rockLight({...inputs,stage,air,color,linear:color,detail:i===0?1:0}) as Node<'vec3'>
      return new Mesh(geometry,material)
    })
    scene.add(...rocks)
    return ()=>{
      for(const mesh of rocks){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    }
  })
}
