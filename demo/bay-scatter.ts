import {BufferAttribute,Color,DataTexture,DoubleSide,LinearFilter,LinearMipmapLinearFilter,IcosahedronGeometry,Mesh,MeshBasicMaterial,Vector3 as V} from 'three/webgpu'
import {Batch} from './assets-geometry'

const {sin,cos,min,max,abs}=Math

// Draw the next point in two receding planes. Cut terraces in the exposed
// face, with a gentler turf slope up to the skyline.
function headland(batch:Batch,sun:V,x:number,z:number,width:number,h:number,phase:number){
  const haze=new Color(.5,.675,.86)
  const normal=new V(),edge=new V()
  let last:V[]=[]
  for(let i=0;i<=312;i++){
    const t=i/312
    const rough=.08*sin(43*t)+.048*cos(78*t+phase)+.025*sin(193*t)+.015*cos(447*t)+.009*sin(813*t)
    const height=h*(.78+.23*cos(9*t+phase)+.11*sin(24*t)+rough)*min(1,t*6,(1-t)*5)**.71
    const face=z+17*cos(6*t+phase)+22*rough
    const row:V[]=[]
    for(const [f,depth] of [[0,0],[.21,1],[.34,4],[.67,3],[.78,6],[1,13],[.8,22]]){
      const p=new V(x+width*t-f*3,f===0?-4:height*f+.23*sin(i*3+f*4),face-depth+sin(i+f))
      const j=row.length
      if(i&&j){
        normal.subVectors(p,row[j-1]).cross(edge.subVectors(last[j],p)).normalize()
        const tint=new Color(j>=5?0x79743c:0x584d45).multiplyScalar(.54+max(0,normal.dot(sun)))
        const fog=1-Math.exp(-.006*p.length()-.38*(1-f))
        batch.quad(last[j-1],row[j-1],p,last[j],tint.lerp(haze,fog))
      }
      row.push(p)
    }
    last=row
  }
}

// Paint small clusters of leaves on a single mip-filtered spray. The
// overlapping outer clusters break up its silhouette even at beach level.
function saltLeaves(random:()=>number){
  const pixels=new Uint8Array(128*128*4)
  // Give transparent texels the midtone so filtered edges stay green.
  for(let i=0;i<pixels.length;i+=4)pixels[i]=pixels[i+1]=pixels[i+2]=104
  for(let i=0;i<52;i++){
    const a=i*2.4,r=50*Math.sqrt(random())
    const u=64+r*cos(a),v=64+r*sin(a),light=.22+.77*random()
    for(let j=0;j<23;j++){
      const d=14*random(),t=random()*6.28
      const x=u+d*cos(t),y=v+d*sin(t),l=1.4+1.74*random()
      const value=min(255,255*light*(.51+.78*random()))
      for(let z=max(0,Math.ceil(y-l));z<=min(127,y+l);z++){
        for(let k=max(0,Math.ceil(x-l));k<=min(127,x+l);k++){
          if((k-x)**2+1.38*(z-y)**2>l*l)continue
          const offset=4*(128*z+k)
          pixels[offset]=pixels[offset+1]=pixels[offset+2]=value
          pixels[offset+3]=255
        }
      }
    }
  }
  const map=new DataTexture(pixels,128,128)
  map.magFilter=LinearFilter
  map.minFilter=LinearMipmapLinearFilter
  map.generateMipmaps=true
  map.needsUpdate=true
  return map
}

// Small visual inclusions are embedded in the heightfield, which owns
// collision and the larger submerged spurs.
export function bayScatter(bed:(x:number,z:number)=>number,sun:V,mask:Float32Array,size:number){
  let seed=10919
  const random=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const batch=new Batch(60000)
  headland(batch,sun,-365,-173,303,19,.7)
  headland(batch,sun,-231,-96,166,10,2.4)

  // Feather contact and a short shadow into the baked sun visibility.
  function shade(x:number,z:number,r:number){
    const u=x*7+(size-1)/2,v=z*7+(size-1)/2
    const extent=r*10
    for(let j=Math.ceil(v-extent);j<=v+extent;j++)for(let i=Math.ceil(u-extent);i<=u+extent;i++){
      const k=2*(j*size+i)+1
      const dx=i-u+r*3*sun.x,dz=j-v+r*3*sun.z
      mask[k]=min(mask[k],(dx*dx+dz*dz)/(r*r*52))
    }
  }

  // Let grass fill the gaps in low drifts of salt-tolerant scrub.
  const brush=new Batch(60000)
  const root=new V(),side=new V(),tip=new V(),bud=new V(),tint=new Color()
  const olive=new Color(0x77814c),sage=new Color(0x6c7e68)
  const base=new V(),top=new V(),dark=new Color()
  for(let i=0;i<15500;i++){
    const x=random()*50-25,z=random()*33-10
    const y=bed(x,z)
    const cover=.44*sin(1.3*x+.5*z)+.35*cos(.9*z-.7*x)
    if(y<2.93+cover+random()*1.35&&!(z>16&&y>1.78+cover*.53+random()*.63))continue
    const dx=bed(x+.14,z)-y,dz=bed(x,z+.14)-y
    if(abs(dx)+abs(dz)>.16+random()*.12)continue
    const patch=.53*sin(1.16*x+.39*z)+.41*cos(.93*z-.76*x)+.23*cos(2.3*z+x)
    if(patch+.68*random()<.31){
      const h=.07+.12*random()
      for(let j=0;j<10;j++){
        const u=x+.15*(random()-.5),v=z+.15*(random()-.5)
        root.set(u,y-.042+(dx*(u-x)+dz*(v-z))/.14,v)
        side.copy(root)
        side.x+=.026
        side.z+=.023
        tip.set(u+h*(.25+.6*random()),root.y+h*(.58+.71*random()),v+h*(random()-.5))
        tint.set(0x92955c).multiplyScalar(.44+.62*random())
        batch.vertex(tip,tint)
        batch.vertex(root,tint.multiplyScalar(.28))
        batch.vertex(side,tint)
      }
      continue
    }
    const radius=(.21+.26*random())*(.96+.24*patch)
    const height=radius*(.43+.22*random()),angle=6.28*random()
    const color=olive.clone().lerp(sage,random()).multiplyScalar(.76+.44*random())
    shade(x,z,radius)
    for(let j=0;j<12;j++){
      const a=angle+2.4*j,u=cos(a),v=sin(a)
      const d=Math.sqrt(j/12),reach=radius*d*.72
      const w=radius*(.32+.28*random()),h=height*(1.55-.86*d*d)*(.85+.32*random())
      const cx=x+reach*u,cz=z+reach*v
      const rise=bed(cx,cz)-y
      if(abs(rise)>radius*.75)continue
      // Alternate inward and outward lean so the outer sprays turn
      // back into the crown instead of radiating like palm fronds.
      const lean=j%2?.76:-.76
      const turn=a+.87*sin(2.1*j)
      root.set(cx-lean*w*u,y-.13*radius+.61*rise,cz-lean*w*v)
      tip.set(cx+lean*w*u+.24*h,y+h+.87*rise,cz+lean*w*v)
      side.set(-sin(turn)*w,.23*w*sin(3*a),cos(turn)*w)
      base.copy(root).sub(side)
      top.copy(tip).add(side)
      tint.copy(color).multiplyScalar((.73+.77*random())*(.72+.49*max(0,u*sun.x+v*sun.z)))
      dark.copy(tint).multiplyScalar(.44)
      brush.vertex(base,dark)
      brush.vertex(root.add(side),dark)
      brush.vertex(top,tint)
      brush.vertex(top,tint)
      brush.vertex(tip.sub(side),tint)
      brush.vertex(base,dark)
    }
  }
  const leaves=brush.geometry(false)
  const uv=new Float32Array(brush.vertexCount*2)
  for(let i=0;i<uv.length;i+=12)uv.set([0,0,1,0,1,1,1,1,0,1,0,0],i)
  leaves.setAttribute('uv',new BufferAttribute(uv,2))
  const map=saltLeaves(random)
  const foliage=new MeshBasicMaterial({map,side:DoubleSide,vertexColors:true,alphaTest:.33})
  const scrub=new Mesh(leaves,foliage)

  // Keep the original beach scatter independent of shrub density.
  seed=3003255221
  const ico=new IcosahedronGeometry(1,1),unit=ico.attributes.position
  const small=new IcosahedronGeometry(1),chip=small.attributes.position
  const normal=new V(),edge=new V(),face=[new V(),new V(),new V()]
  const rocks:{x:number,z:number,radius:number}[]=[]
  function lump(x:number,y:number,z:number,r:number,shell=false){
    if(r>.22)rocks.push({x,z,radius:r})
    const angle=random()*3.14
    const s=sin(angle),c=cos(angle)
    const tone=random(),width=.48+random()*.45
    const height=shell?.29:.34+random()*.41
    const pos=r<.13?chip:unit
    const color=shell?new Color(0xffe0bb):new Color(0x584d45).lerp(new Color(0xc5ab8a),tone)
    for(let i=0;i<pos.count;i+=3){
      for(let j=0;j<3;j++){
        const u=pos.getX(i+j),v=pos.getY(i+j),w=pos.getZ(i+j)
        const erode=1+.17*sin(7*u+5*w+12*tone)*cos(6*v+5*w)
        const a=u*width*erode,b=w*erode
        const h=min(.72,v+.21*u)*height*erode
        face[j].set(x+r*(a*c-b*s),y+r*h,z+r*(b*c+a*s))
      }
      const [a,b,d]=face
      normal.subVectors(b,a).cross(edge.subVectors(d,a)).normalize()
      const direct=max(0,sun.dot(normal))
      for(const p of face){
        const ao=max(.09,.48+.84*(p.y-y)/r)
        batch.vertex(p,tint.copy(color).multiplyScalar(ao*(.49+direct)))
      }
    }
    shade(x,z,max(.065,r))
  }
  for(const [cx,cz,r] of [[-8,10,.31],[-10,11,.47],[7,10,.19],[9,9,.36],[2,13,.051],[-6,9,.105]]){
    for(let i=0;i<46;i++){
      const x=cx+(random()-.5)*4,z=cz+(random()-.5)*2.7
      const y=bed(x,z)
      if(y<.75&&abs(y-bed(x+.22,z))<.14&&abs(y-bed(x-.22,z))<.14)
        lump(x,y-.008,z,.017+r*random()**4)
    }
  }

  // Follow the last high tide with discontinuous runs of shell and wrack.
  for(let i=0;i<1700;i++){
    const x=random()*20-10,z=12.6-.009*x*x-.72*sin(.38*x)+(random()-.5)*random()*4
    const y=bed(x,z)
    if(abs(x)>8.2||y>.94||y<.18||random()>.56+.29*sin(2*x)+.21*cos(4*z))continue
    if(random()<.93)lump(x,y,z,.013+.046*random()**3,random()<.37)
    else for(let j=0;j<5;j++){
      const a=j*2.4+random(),l=.08+.15*random(),dx=cos(a)*l,dz=sin(a)*l
      root.set(x,y+.002,z)
      side.copy(root)
      const color=new Color(0x473123).multiplyScalar(.41+.97*random())
      for(let k=1;k<=4;k++){
        const t=k*.25,bend=.12*sin(j+5*t)
        const u=x+t*dx-bend*dz,v=z+t*dz+bend*dx
        const width=.087*sin(3*t)
        bud.set(u,bed(u,v)+.004+.025*sin(3*t)*random(),v)
        tip.set(u-width*dz,bud.y+.006*cos(k+j),v+width*dx)
        batch.quad(root,bud,tip,side,tint.copy(color).multiplyScalar(.5+.76*random()))
        root.copy(bud)
        side.copy(tip)
      }
      shade(x,z,l*.7)
    }
  }
  ico.dispose();small.dispose()
  const material=new MeshBasicMaterial({vertexColors:true,side:DoubleSide})
  const geometry=batch.geometry(false)
  const mesh=new Mesh(geometry,material)
  mesh.add(scrub)
  return {mesh,rocks,dispose(){
    mesh.removeFromParent();geometry.dispose();material.dispose()
    leaves.dispose();foliage.dispose();map.dispose()
  }}
}
