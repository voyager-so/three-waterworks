import type { Rain } from '../src/rain'
import { attribute, cameraPosition, positionGeometry, positionWorld, texture, uniform, wgsl, wgslFn } from 'three/tsl'
import { Color, DoubleSide, MeshBasicNodeMaterial, Vector3 as V, type Node } from 'three/webgpu'
import { SUN, type WaterStyle } from '../src/waves'
import { frothTexture } from '../src/spectral/froth'
import { outcrop } from './outcrop'
import { Batch } from './assets-geometry'
import { reefFooting } from './assets-seabed'
import { IslandBatch, lighthouse, palm } from './assets-landmarks'

export type Rock = { x: number, z: number, radius: number }

const tau = Math.PI*2
const palettes = {
  reef:   { rock:0x856f59, plants:0x4e6523, haze:0xc4edf0, sky:0x43839c },
  storm:  { rock:0x515861, plants:0x4e4f38, haze:0x8297ac, sky:0x21344a },
  sunset: { rock:0x6a433f, plants:0x41332b, haze:0xf49480, sky:0x452a40 },
}

// World-space strata and lichen break up facets without a texture atlas.
const pores=wgsl(`fn cliffGrain(uv:vec2f)->f32{
  let i=floor(uv);
  let f=fract(uv);
  let u=f*f*(3.-2.*f);
  let a=fract(dot(i,vec2f(.1099,.4131))+vec4f(.0,.1099,.4131,.5230));
  let h=fract((a+39.14)*a*31.17);
  return mix(mix(h.x,h.y,u.x),mix(h.z,h.w,u.x),u.y);
}`)
const breeze=wgslFn(`fn coastWind(p:vec3f,flex:f32,t:f32)->vec3f{
  if(flex<=0.){return p;}
  let gust=sin(1.7*t+.51*p.z+.34*p.x)+.31*sin(3.1*t+p.z+.71*p.y);
  return p+flex*gust*vec3f(.018,-.009,.006);
}`)
const patina=wgslFn(`fn cliffColor(p:vec3f,c:vec3f,t:f32,flex:f32)->vec3f{
  let q=p.xz+p.y*vec2f(.35,.91);
  let a=cliffGrain(q*1.1);
  let b=cliffGrain(p.xy*5.3+p.z*vec2f(-2.3,1.65)+.56*a);
  let c0=cliffGrain(q*15.8+.38*b);
  let micro=cliffGrain(q*49.)-.5;
  let d=length(fwidth(p));
  let bed=3.8*p.y+.36*p.x-.21*p.z+1.15*a+.23*b;
  let layer=cliffGrain(vec2f(.41*p.x+.23*p.z,bed));
  let joint=1.-smoothstep(.015,.095+d,abs(layer-.32));
  let tide=p.y+.22*(a-.5)+.13*(b-.5)+.067*(c0-.5);
  let wet=1.-smoothstep(.1,.49,tide);
  let grain=1.+.49*(a-.5)+.46*(b-.5)+.41*(c0-.5)+.38*micro*(1.-smoothstep(.01,.049,d));
  let mineral=1.-smoothstep(1.04,1.4,c.g/max(.001,c.r));
  let cracks=.86+.39*layer-.34*joint*(1.-smoothstep(.04,.22,d));
  let specks=smoothstep(.68,.84,.32*a+.41*b+.27*c0);
  let near=(1.-smoothstep(26.,67.,length(p.xz)))*smoothstep(-1.5,-.06,p.y);
  let algae=smoothstep(.46,.78,.5*a+.32*b+.18*c0)*(1.-smoothstep(.42,1.22,tide));
  let stone=c*grain*mix(1.,cracks,mineral)+mineral*specks*vec3f(.094,.085,.044);
  let detail=stone*mix(vec3f(1.),vec3f(.42,.73,.31),algae)*mix(1.,.36,wet);
  let lamp=smoothstep(.85,.95,c.r)*(1.-smoothstep(.28,.45,c.b))*smoothstep(5.93,6.24,p.y);
  let glow=pow(saturate(cos(t*2.4)),19.);
  return select(c,mix(c,detail,.95*near),flex==0.)+lamp*vec3f(4.,2.1,.93)*(.28+glow);
}`,[pores])
const island=wgslFn(`fn islandColor(p:vec3f,eye:vec3f,c:vec3f,t:f32,flex:f32,
    map:texture_2d<f32>,smp:sampler,haze:vec3f)->vec3f{
  let n=normalize(cross(dpdx(p),dpdy(p)));
  let a=mineral(p*.089,n,map,smp);
  let b=mineral(p*.51,n,map,smp);
  let fine=mineral(p*2.19,n,map,smp);
  let tide=p.y+.26*(a.r-.5)+.13*(b.g-.5)+.09*(fine.r-.5);
  let wet=1.-smoothstep(.16,.58,tide);
  let algae=(1.-smoothstep(.31,.83,tide))*smoothstep(.32,.71,.59*b.g+.41*fine.g);
  let turf=smoothstep(1.01,1.34,c.g/max(.001,c.r));
  let rock=(c+.037)*coastalBeds(p,n,a,b,fine);
  let dry=mix(rock,c*vec3f(.92,.91,1.14)*(.27+.64*b.r+.72*fine.g),turf);
  let stone=dry*mix(vec3f(1.),vec3f(.53,.84,.31),algae)*(1.-.63*wet);
  let range=length(p.xz);
  let ridge=c*(.86+.18*a.g+.12*b.r);
  let detail=mix(ridge,stone,smoothstep(-.45,.04,p.y)*(1.-smoothstep(25.,66.,range)));
  let spray=exp(-.7*max(0.,p.y))*smoothstep(25.,107.,range);
  let mist=1.-exp(-.003*max(0.,length(eye-p)-29.)-.27*spray);
  let foliage=c*(.67+.44*fine.g);
  let tint=select(select(c,foliage,flex>0.),detail,flex==0.);
  let lamp=smoothstep(.85,.95,c.r)*(1.-smoothstep(.28,.45,c.b))*smoothstep(5.93,6.24,p.y);
  let glow=pow(saturate(cos(t*2.4)),19.);
  return mix(tint,haze,mist)+lamp*vec3f(4.,2.1,.93)*(.28+glow);
}`,[outcrop])

export function coastFinish(rain?:Rain,style?:WaterStyle){
  const time=uniform(0)
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const flex=attribute('flex','float')
  material.positionNode=breeze({p:positionGeometry,flex,t:time}) as Node<'vec3'>
  const args={p:positionWorld,c:attribute('color','vec3'),t:time,flex}
  if(style==='reef'||style==='storm'){
    const tile=frothTexture(),map=texture(tile)
    tile.anisotropy=1
    const haze=uniform(new Color(palettes[style].haze))
    material.colorNode=island({...args,eye:cameraPosition,map,smp:map,haze}) as Node<'vec3'>
    material.addEventListener('dispose',()=>tile.dispose())
  }else material.colorNode=patina(args) as Node<'vec3'>
  if(rain)material.colorNode=rain.haze((material.colorNode as Node<'vec3'>).mul(rain.flash.mul(1.75).add(1)))
  return {material,time}
}

// Two hazy mountain chains leave a narrow opening over the channel.
function ridge(b:Batch, distance:number, angle:number, arc:number, height:number, tint:Color) {
  const count = 146
  // Project spurs towards the channel, leaving deeper gullies in haze.
  let prev:{p:V,c:Color}[]=[]
  for(let i=0;i<=count;i++){
    const t=i/count,u=angle+(t-.5)*arc
    const h=(1-.18*Math.cos(u*21)-.23*Math.sin(u*9)+.06*Math.sin(u*45)
      +.04*Math.cos(u*99)+.03*Math.cos(u*301))*Math.sin(t*Math.PI)**.53
    const row=Array.from({length:4},(_,j)=>{
      const f=j/3,v=u+.083*(1-f)*Math.sin(9*u+distance)
      const spur=.48*Math.sin(29*v+distance)+.26*Math.cos(68*v+f)+.22*Math.cos(123*v)
      const r=distance-height*(1-f)*(1.4+spur)
      const y=height*h*f*(1+.65*spur*(1-f))-(j===0?6:0)
      const slope=.46*Math.cos(29*v+distance)-.31*Math.sin(68*v+f)-.23*Math.sin(123*v)
      const c=tint.clone().multiplyScalar(1+.44*(1-f)**2+.24*slope*f+.16*spur)
      return {p:new V(r*Math.cos(u),y,r*Math.sin(u)),c}
    })
    if(i)for(let j=1;j<row.length;j++){
      const a=prev[j-1],d=row[j-1],e=row[j],g=prev[j]
      b.vertex(a.p,a.c);b.vertex(d.p,d.c);b.vertex(e.p,e.c)
      b.vertex(a.p,a.c);b.vertex(e.p,e.c);b.vertex(g.p,g.c)
    }
    prev=row
  }
}

// Bake the light from central differences across adjacent rings. A shared
// vertex has the same colour on both sides of every triangle diagonal.
export function cliffRings(batch:Batch,rows:V[][],rock:Color,plants:Color,sun:V,growth:boolean){
  const n=rows[0].length,last=rows.length-1
  let prev:Color[]=[]
  const across=new V(),normal=new V()
  for(let j=0;j<=last;j++){
    const row=rows[j],lo=rows[Math.max(0,j-1)],hi=rows[Math.min(last,j+1)]
    const colors=row.map((p,i)=>{
      across.subVectors(row[(i+1)%n],row[(i+n-1)%n])
      if(j===last)normal.set(0,1,0)
      else normal.subVectors(hi[i],lo[i]).cross(across).normalize()
      const erosion=Math.sin(.97*p.x+1.32*p.z)+.51*Math.sin(3.6*p.x-2.13*p.z)
      const slope=normal.y+.17*erosion
      const moss=growth?Math.max(0,Math.min(1,(slope-.37)*2.3,(p.y-.39)*2)):0
      const light=.34+.21*normal.y+Math.max(0,normal.dot(sun))*1.13
      return rock.clone().lerp(plants,moss).multiplyScalar(light*(.91+.094*erosion))
    })
    if(j)for(let i=0;i<n;i++){
      const k=(i+1)%n
      batch.vertex(lo[i],prev[i]);batch.vertex(row[i],colors[i]);batch.vertex(lo[k],prev[k])
      if(j<last){
        batch.vertex(row[i],colors[i]);batch.vertex(row[k],colors[k]);batch.vertex(lo[k],prev[k])
      }
    }
    prev=colors
  }
}

/** Terrain is shaded once, at build time. Keep it off the GPU lighting path. */
export function coast(style:WaterStyle,brush?:IslandBatch) {
  const batch = new IslandBatch(style==='reef' ? 162000 : 110000)
  const sun = new V(...SUN[style]).normalize()
  const palette = palettes[style]
  const haze = new Color(palette.haze)
  const rocks: Rock[] = []
  let seed = 123
  const random = () => (seed = (Math.imul(1664525,seed)+1013904223)>>>0)/4294967296

  // The additional detail has its own random stream. Preserve the absolute
  // rock coordinates the interactive foam and navigation route rely on.
  let stream=212
  const rand=()=> (stream=Math.imul(stream,1664525)+1013904223>>>0)/4294967296

  // A separate stream and mesh keep ground cover out of both the
  // collision layout and the camera clearance envelope.
  let growth=929
  const leaf=()=> (growth=Math.imul(growth,1664525)+1013904223>>>0)/4294967296
  function thicket(b:Batch,p:V,r:number){
    const reef=style==='reef'
    const paint=new Color(reef?leaf()<.47?0x4a6824:0x749239:leaf()<.58?0x6b6743:0x837848)
    const tint=new Color(),tip=new V(),edge=new V(),bud=new V()
    for(let i=0;i<12;i++){
      const a=i*2.4,x=Math.cos(a),z=Math.sin(a)
      const l=r*(.21+.91*leaf()),h=(1.33*r-.69*l)*(.53+.7*leaf())
      const w=r*(reef?.19:.065)
      tip.set(p.x+l*x+.43*h,p.y+h,p.z+l*z)
      edge.set(p.x+.59*l*x-w*z+.12*h,p.y+.73*h,p.z+.59*l*z+w*x)
      const direct=Math.max(0,x*sun.x+z*sun.z)
      tint.copy(paint).multiplyScalar((.53+.79*direct)*(.62+.69*leaf()))
      b.vertex(tip,tint)
      b.vertex(edge,tint.multiplyScalar(.67))
      b.vertex(p,tint.multiplyScalar(.38))
      if(reef){
        bud.set(tip.x+w*z,tip.y-w,tip.z-w*x)
        b.tri(tip,bud,edge,tint.multiplyScalar(2.86))
      }
    }
  }

  // Coastal pines have high wind-sheared crowns and uneven skirts.
  function pine(p:V,h:number){
    const top=p.clone().add(new V(-(.046+.21*rand())*h,h,(rand()-.5)*.19*h))
    const skirt=.21+.35*rand(),width=.16+.2*rand(),phase=rand()*tau
    const first=batch.vertexCount
    batch.rod(p,top,.024*h,0x291b25,.004*h,5)
    const count=29+Math.floor(rand()*17)
    for(let j=0;j<count;j++){
      const a=2.4*j+phase+rand()*.57,t=skirt+(1-skirt)*j/count
      const length=h*width*(.65+.55*rand())*(1-t)**.58*(.86+.26*Math.sin(31*t+phase))
      const point=p.clone().lerp(top,t)
      const tip=point.clone().add(new V(length*(Math.cos(a)-.21),(.29-rand()*.56)*length,length*Math.sin(a)))
      const bud=p.clone().lerp(top,Math.min(1,t+.06+rand()*.09))
      const tint=new Color(0x322530).multiplyScalar(.41+.69*rand()+.78*t)
      for(const s of [-1,1]){
        const edge=point.clone().lerp(tip,.68).add(new V(-Math.sin(a),-.52*s,Math.cos(a)).multiplyScalar(s*length*.32))
        batch.tri(bud,edge,tip,tint)
        batch.tri(point,bud,edge,tint)
      }
    }
    batch.mark(first,p)
  }

  // Clusters of broad-leaf shrubs, grass and broken bedrock cling to ledges.
  function scrub(p:V,r:number){
    const c=style==='reef'?new Color(rand()<.5?0x537b27:0x638730):
      style==='storm'?new Color(0x76643c):new Color(0x512d2a)
    const count=style==='reef'?18:11
    for(let i=0;i<count;i++){
      const a=i*2.4,l=r*(.54+.59*rand())
      const x=Math.cos(a)*l,z=Math.sin(a)*l
      const tip=p.clone().add(new V(x,l*(1.17-1.54*i/count),z))
      const mid=p.clone().lerp(tip,.56)
      mid.y+=l*.26
      const color=c.clone().multiplyScalar(.27+.74*rand()*(1.46-i/count))
      for(const side of [-1,1]){
        const edge=mid.clone().add(new V(-z*side,-l*.49,x*side).multiplyScalar(.148))
        batch.tri(p,mid,edge,color)
        batch.tri(mid,edge,tip,color)
      }
    }
  }
  function ledge(p:V,r:number){
    const n=6,phi=rand()*tau
    const rock=new Color(palette.rock).multiplyScalar(.38+.82*rand())
    const ring=Array.from({length:n},(_,i)=>{
      const a=phi+i*tau/n
      return new V(Math.cos(a)*r,.16*r*Math.sin(a*3.7),Math.sin(a)*r)
    })
    let last:V[]=[]
    for(const [h,w] of [[-.78,1.1],[.04,1],[.27,.73]]){
      const next=ring.map(q=>new V(p.x+q.x*w,p.y+h*r+q.y*w,p.z+q.z*w))
      if(last.length)for(let i=0;i<n;i++){
        const j=(i+1)%n
        const normal=next[i].clone().sub(last[i]).cross(last[j].clone().sub(last[i])).normalize()
        const k=.32+.29*normal.y+1.17*Math.max(0,normal.dot(sun))
        batch.quad(last[i],next[i],next[j],last[j],rock.clone().multiplyScalar(k))
      }
      last=next
    }
    for(let i=0;i<n;i++)batch.tri(last[i],last[(i+1)%n],new V(p.x,p.y+.31*r,p.z),rock)
  }

  for (const [distance,angle,arc,h] of [
    [155,-1.4,1.7,15],[151,-3.12,1.81,19],[140,.95,2.3,14],
    [93,-2.85,1.1,7],[81,-1.32,1.05,11],[77,1.9,1.61,6],
  ]) {
    const strength = style==='storm' ? 1.3 : style==='sunset' ? .66 : 1
    ridge(batch,distance,angle,arc,h*strength,
      new Color(palette.sky).lerp(haze,distance*.0038))
  }

  const shadows:{first:number,end:number,x:number,z:number,r:number,height:number}[]=[]
  // Skewed strata, depressed ledges and streaks of growth on upward faces.
  function crag(x:number,z:number,r:number,height:number) {
    const n = r > 3 ? 28 : 13, steps = r > 3 ? 14 : 7
    const seed = random()*tau, stretch = .68+random()*.36
    const drift = (random()-.52)*.64
    const rock = new Color(palette.rock).multiplyScalar(.72+random()*.55)
    const plants = new Color(palette.plants)
    const distance=Math.hypot(x,z)
    const mist = Math.min(.31, Math.max(0, (distance-19)/225))
    if (Math.abs(x)<32+r && Math.abs(z)<32+r) rocks.push({x,z,radius:r*.86})
    const decorate = (a:V,b:V,c:V) => {
      const level = (a.y+b.y+c.y)/3
      random() // Preserve the rock layout stream formerly consumed by face tint.
      if(brush&&r>2&&level>.58&&distance<59&&leaf()<(style==='reef'?.41:.17)){
        const normal=b.clone().sub(a).cross(c.clone().sub(a)).normalize()
        if(normal.y>.56){
          const p=a.clone().add(b).add(c).multiplyScalar(1/3)
          const size=Math.min(r*.132,style==='reef'?.64:.31)*(.49+.75*leaf())
          thicket(brush,p,size)
        }
      }
      if(r>1.4&&distance<33&&level>.11&&level<height*.95){
        const normal=b.clone().sub(a).cross(c.clone().sub(a)).normalize()
        const top=normal.y>.53 && level>.54 && r>2
        const center=a.clone().add(b).add(c).multiplyScalar(1/3)
        const size=Math.min(.47,r*.115)*(.47+.88*rand())
        if(top&&rand()<(style==='reef'?.18:.083)){
          scrub(center,size)
        } else if(rand()<.105){
          ledge(center,size)
        }
      }
    }
    const underwater=style==='reef' && distance<33
    const rows:V[][]=[]
    batch.setHaze(haze,mist)
    brush?.setHaze(haze,mist)
    for (let j=0;j<=steps;j++) {
      const t = j/steps, ring: V[] = []
      for(let i=0;i<n;i++) {
        const a = tau*i/n
        const cut = .18*Math.cos(3*a+seed+t)+.095*Math.sin(6*a+1.5*t)
          +.068*Math.sin(11*a+seed)+.033*Math.sin(17*t+3*a)
          -.079*Math.max(0,Math.cos(8*a+seed+1.7*t))**4
        const slope = style==='storm' ? 1-t**1.45 : 1-t**3.4
        const radius = r*(1+cut+.06*random())*Math.sqrt(slope)
        const y = t*height - (j===0 ? (underwater ? .11 : 1.95) : 0)
          +height*(.045*Math.sin(a*2+seed)+.04*(random()-.5)) * Math.sin(t*Math.PI)
        ring.push(new V(x+radius*Math.cos(a)+r*t*drift,y,z+stretch*radius*Math.sin(a)))
      }
      if(j===0 && underwater) reefFooting(batch,ring,x,z,r,rock)
      const prev=rows[j-1]
      if(j>0) for(let i=0;i<n;i++) {
        const k=(i+1)%n
        decorate(prev[i],ring[i],prev[k])
        if(j<steps) decorate(ring[i],ring[k],prev[k])
      }
      rows.push(ring)
    }
    const first=batch.vertexCount
    cliffRings(batch,rows,rock,plants,sun,r>2)
    if(brush&&distance<33&&r>2)shadows.push({first,end:batch.vertexCount,x:x+drift*r,z,r,height})
    batch.setHaze(haze,0)
    return drift
  }

  // Layout in the initial camera's lateral / far axes. Reserve the inner
  // lagoon for the launch trajectory, and the gap ahead for a sun path.
  const place = (u:number,v:number) => new V(.841*u-.541*v,0,-.541*u-.841*v)
  for (const [u,v,r,h,trees] of [
    [-42,38,10,8],[-27,41,7,8,7],[-20,42,5,6,4],[-13,41,3,3],
    [48,44,12,10],[38,45,9,5,10],[19,57,6,2],[23,47,2,1],
    [15,15,4.5,2.7,5],[19,15,3,2.1],[11,13,2.2,1.35],
    [-13,9,2.75,1.6,3],[-11.3,6.3,1.35,.81],[3,18,1.17,.62],
    [20,-7,5,7,6],[-23,-13,7,4,7],[-19,-17,4,3,5],[15,-28,6,2],
  ]) {
    // Keep the storm beacon clear of the upper-right controls.
    const beacon=style==='storm'&&u===15&&v===15
    const p = beacon?place(12.3,17.8):place(u,v)
    const height=h*(style==='sunset' ? .76 : 1)
    const drift=crag(p.x,p.z,r,height)
    const fog=Math.min(.31,Math.max(0,(Math.hypot(p.x,p.z)-19)/225))
    if (beacon) {
      const first=batch.vertexCount
      lighthouse(batch,new V(p.x+drift*r,2.64,p.z))
      batch.mark(first)
    } else if (trees && style!=='storm') {
      batch.setHaze(haze,fog)
      const count=style==='reef' ? trees : trees*2
      for(let k=0;k<count;k++) {
        const a=k*2.4+r
        const root=new V(p.x+(drift*.73+Math.cos(a)*.4)*r,height*.53,p.z+Math.sin(a)*r*.37)
        const size=1.13+height*.56+.57*Math.sin(k*3.88)
        if (style==='reef') palm(batch,root,size,a)
        else pine(root,size*(.69+.31*rand()))
      }
      batch.setHaze(haze,0)
    }
    // Broken shoals. Distinct radii give the sim an irregular collision rim.
    for(let k=0;k<5;k++) {
      const a=random()*tau, size=(.07+random()*.23)*r
      crag(p.x+Math.cos(a)*r,p.z+Math.sin(a)*r*.88,size,size*(.5+.6*random()))
    }
  }
  const geometry=batch.build()
  // Soft occlusion at the crown, shifted down-sun across the rock.
  const {position,color}=geometry.attributes
  for(const {first,end,x,z,r,height} of shadows){
    for(let i=first;i<end;i++){
      const dx=(position.getX(i)-x)/r+.23*sun.x
      const dz=(position.getZ(i)-z)/r+.23*sun.z
      const k=1-.52*Math.max(0,1-1.54*(dx*dx+dz*dz))*Math.max(0,position.getY(i)/height)
      color.setXYZ(i,k*color.getX(i),k*color.getY(i),k*color.getZ(i))
    }
  }
  return {geometry, rocks}
}
