import {BufferAttribute,Color,DoubleSide,Mesh,MeshBasicNodeMaterial,Vector3,
  type BufferGeometry,type Node,type Scene,type Texture} from 'three/webgpu'
import {attribute,cameraPosition,normalWorld,positionWorld,texture,uniform,uv,wgslFn} from 'three/tsl'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {loadShore} from './materials/bay-maps'
import {shape} from './materials/bay-rock'
import {createPlants,shadePlants,type Plant} from './plants'

const {abs,min,max,cos,sin}=Math
type Bed=(x:number,z:number)=>number

const relief=wgslFn(`fn escarpment(p:vec3f,eye:vec3f,up:vec3f,st:vec2f,occlusion:f32,
    sun:vec3f,stone:vec3f,normalMap:vec3f,grain:vec3f,forest:f32)->vec3f{
  let view=normalize(eye-p);
  let a=cross(dpdy(p),up);
  let b=cross(up,dpdx(p));
  let tx=a*dpdx(st.x)+b*dpdy(st.x);
  let ty=a*dpdx(st.y)+b*dpdy(st.y);
  let scale=inverseSqrt(max(1.e-18,max(dot(tx,tx),dot(ty,ty))));
  let bump=normalMap.xy*2.-1.+.42*(grain.xy-.5);
  let face=up*sign(dot(up,view));
  let n=normalize(face+scale*(ty*bump.y-tx*bump.x)*1.53);
  let wet=1.-smoothstep(.14,.83,p.y+.39*(stone.r-.15)+.12*bump.x);
  let key=max(0.,dot(n,sun));
  let sky=vec3f(.39,.46,.59)*(.62+.36*n.y);
  let beam=vec3f(1.54,1.36,1.09)*key;
  let moss=smoothstep(.14,.72,n.y+.39*bump.y+.32*sin(p.x*2.4+p.z)+.53*(grain.g-.5))*
    smoothstep(.47,2.4,p.y)*(.36+.64*forest);
  let grit=clamp(.44+1.13*grain.g,.46,1.52);
  let mineral=mix(stone,vec3f(dot(stone,vec3f(.36,.53,.11))),.53);
  let pigment=mineral*mix(vec3f(1.74,1.43,1.38),vec3f(1.04,1.08,1.13),forest);
  let base=grit*mix(pigment,pigment*vec3f(.53,1.21,.25),moss);
  let spray=forest*(1.-smoothstep(4.,8.,abs(p.x)+bump.x));
  let damp=max(wet,spray);
  let glint=pow(saturate(dot(reflect(-view,n),sun)),71.);
  let shine=.036+.34*pow(1.-saturate(dot(n,view)),4.);
  let lit=occlusion*(base*(sky+beam)*(1.-.56*damp)+damp*(shine*sky+.62*glint));
  let d=distance(eye,p);
  let fog=1.-exp(-mix(.0017*d,.000135*d*d,forest));
  return mix(lit,mix(vec3f(.64,.81,.99),vec3f(.37,.58,.68),forest),fog);
}`)

function slabs(parts:BufferGeometry[],maps:Texture[],sun:Vector3,plants:Plant[],forest:boolean,film?:Pool['film']){
  const g=mergeGeometries(parts)
  g.computeVertexNormals()
  g.setAttribute('color',new BufferAttribute(new Float32Array(g.attributes.position.count*3).fill(1),3))
  shadePlants(g,plants,sun)
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  material.colorNode=relief({p:positionWorld,eye:cameraPosition,up:normalWorld,st:uv(),
    occlusion:attribute('color','vec3').r,sun:uniform(sun),stone:texture(maps[0]).rgb,
    normalMap:texture(maps[1]).rgb,grain:texture(maps[1],uv().mul(8.3)).rgb,forest:forest?1:0}) as Node<'vec3'>
  if(film)material.colorNode=film(material.colorNode)
  return new Mesh(g,material)
}

// Bend the 41 m face around the dry sides of the two points. Retreat
// both cut ends and the back of the crown into the existing terrain.
function point(p:Vector3,side:number,bed:Bed){
  const {x:u,y:h,z:v}=p
  const a=side*u*.077+.08
  const y=h*(side>0?.65:.51)-1.1+.24*sin(.78*u)+.083*v
  const edge=min(1,(20.55-abs(u))*.35)
  const r=(1.04+.047*(v-1.6)-.034*h-.034*max(0,h-5))*(.59+.41*edge)
  const z=6+(side>0?21.2:19)*sin(a)*r
  const cx=side>0?28:-24+.28*z
  const x=cx-side*(side>0?11.24:10.14)*cos(a)*r
  // The shallow toe must meet the same shoreline as the swash. Pull
  // loose scan fragments inland below local high water.
  let tuck=0
  if(y<2.8){
    while(tuck<.76&&bed(x+(cx-x)*tuck,z+(6-z)*tuck)<.08)tuck+=.025
    tuck*=min(1,(2.8-y)/1.68)
  }
  p.set(x+(cx-x)*tuck,y-1.9*(1-edge),z+(6-z)*tuck)
}

function wall(p:Vector3,side:number,upper:boolean){
  const {x:u,y:h,z:v}=p
  const t=side*u*(upper?-1:1)
  const edge=min(1,(20.55-abs(t))*.34)
  // Pin the inner edge behind the lip. Offset upper and lower courses
  // so fractures and aprons overlap instead of ending on a level seam.
  const x=side*(2.59+(20.55+t)*.62+.32*sin(h*.7+t))
  const crown=(upper?4.86:-1.44)+h*(upper?.92:1.03)+.63*sin(.41*t+side)+.13*v
  // Roll the cut rim below the crest instead of showing the back of
  // the scanned cliff as a straight fin against the sky.
  const y=crown-(upper?max(0,crown-8.7)*max(0,1-(20.55+t)*.24):0)
  const z=(upper?-2.32:-1.92)+v*.64+.58*cos(x*.61)-4.85*(1-edge)-.31*max(0,h-6)
  p.set(x,y,z)
}

// Seed plants on actual ledges in the bent scan. Testing each triangle's
// projected area avoids denser growth on finely triangulated surfaces.
function pockets(walls:BufferGeometry[],bed?:Bed){
  const plants:Plant[]=[]
  let seed=732
  const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),n=new Vector3()
  for(const g of walls){
    const ids=g.index!,p=g.attributes.position
    for(let i=0;i<ids.count;i+=3){
      a.fromBufferAttribute(p,ids.getX(i))
      if(a.y<(bed?1.43:.95)||!bed&&abs(a.x)<4.1)continue
      b.fromBufferAttribute(p,ids.getX(i+1)).sub(a)
      c.fromBufferAttribute(p,ids.getX(i+2)).sub(a)
      n.crossVectors(b,c)
      if(abs(n.y)<n.length()*.39||rand()>abs(n.y)*(bed?1.9:.87))continue
      const root=a.clone().addScaledVector(b,.33).addScaledVector(c,.33)
      if(bed&&bed(root.x,root.z)>root.y+.05)continue
      if(!bed&&root.z<-4.9)continue
      const height=.23+rand()**2*(bed?.71:.54)
      root.y-=height*.143
      const kind=bed?rand()<.75?'scrub':'sumac':'fern'
      plants.push({kind,root,height,width:bed?1.46:1.22,tint:bed?
        new Color(.84,1,.73):new Color(1.21,1.62,.8)})
    }
  }
  return plants
}

export interface Crag {
  x:number
  z:number
  r:number
  y:number
  low:number
  angle:number
  first:number
  end:number
}

// Preserve the crest, fracture direction and buried toe of the clearance
// mesh. The scan includes a wide floor apron which must stay inside the
// same footprint as the original columns along the pool.
function crag(p:Vector3,{x,z,r,y,low,angle}:Crag){
  const s=r*(.56+.32*min(1,max(0,p.y*3.6)))
  const u=(p.x+.15)*s,v=(p.z+.19)*s
  const t=min(1,p.y*.94)
  // A small cobble does not need the full depth of the river bed.
  // Stop at one radius below its shoulder to avoid needle-like edges.
  const foot=max(low,min(-.12,y-1.31*r))
  p.set(x+u*cos(angle)-v*sin(angle),foot+(y-foot)*t+.08*r*sin(u*6.2+v*1.6),
    z+u*sin(angle)+v*cos(angle))
}

type Pool={land:BufferGeometry,crags:Crag[],film?:(base:Node<'vec3'>)=>Node<'vec3'>}
export function escarpment(scene:Scene,plants:Plant[],sun:Vector3,bed?:Bed,pool?:Pool){
  let growth:ReturnType<typeof createPlants>|undefined
  const cliffs=loadShore(({cliff,rock,farRock,talus=farRock},maps)=>{
    const walls:BufferGeometry[]=[],feet:BufferGeometry[]=[]
    for(const side of [-1,1]){
      if(bed)walls.push(shape(cliff,p=>point(p,side,bed)))
      else for(const upper of [false,true])walls.push(shape(cliff,p=>wall(p,side,upper)))
      for(let i=0;i<23;i++){
        const t=i*.71+side
        const s=.34+.83*(.5+.5*sin(4.19*t))**2
        const a=(i-11)*.104
        const z=bed?6+sin(a)*(side>0?20.5:18.2):-.97+.83*cos(t*4.2)
        const x=bed?(side>0?28:-24+.28*z)-side*(side>0?11.5:10.4)*cos(a):side*(5.24+i*.69)
        const y=bed?bed(x,z):0
        if(y<-.42||y>2.14)continue
        feet.push(shape(bed?farRock:talus,p=>{
          const u=(p.x+.18)*s,v=(p.z+.19)*s
          const dx=u*cos(t)-v*sin(t),dz=u*sin(t)+v*cos(t)
          const ground=bed?bed(x+dx,z+dz):0
          const height=y+s*(1.46*p.y-.62)
          p.set(x+dx,min(height,ground+s*(p.y*1.57-.57)),z+dz)
        }))
      }
    }
    const ledges:BufferGeometry[]=[]
    if(pool){
      const ids:number[]=[]
      let i=0
      for(const block of pool.crags){
        for(;i<block.first;i++)ids.push(i)
        i=block.end
        const close=abs(block.x)<7&&block.z>0&&block.r>.65
        const small=block.r<1||block.z>17
        const piece=shape(close?rock:small?talus:farRock,p=>crag(p,block))
        feet.push(piece)
        if(block.r>.68)ledges.push(piece)
      }
      for(;i<pool.land.attributes.position.count;i++)ids.push(i)
      pool.land.setIndex(ids)
    }
    const bracken=pockets(walls.concat(ledges),bed)
    growth=createPlants(scene,bracken,bed?{sun,density:.0017,clear:0}:{sun,haze:new Color(.31,.54,.62),density:.006,clear:10})
    const meshes=[slabs(walls,maps,sun,plants.concat(bracken),!bed,pool?.film),
      slabs(feet,maps.slice(2),sun,plants,!bed,pool?.film)]
    scene.add(...meshes)
    return ()=>{
      growth?.dispose()
      for(const mesh of meshes){
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    }
  })
  return {ready:cliffs.ready.then(()=>growth?.ready),dispose:cliffs.dispose,
    update(t:number){growth?.update(t)}}
}
