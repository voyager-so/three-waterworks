import {BufferAttribute,DoubleSide,Mesh,MeshBasicNodeMaterial,PlaneGeometry,type Node,type Scene,type StorageBufferAttribute} from 'three/webgpu'
import {attribute,cameraPosition,mix,positionWorld,storage,uint,uniform,uv,varying,vec3,wgslFn} from 'three/tsl'
import {loadShore} from './materials/bay-maps'
import {rockBatch,shape} from './materials/bay-rock'
import {headland,platformRadius,skerryRock,towerX} from './beacon-bed'

// Fold the shore scan over the solver's rock shoulders. Keep the crevices
// and exposed strata, burying the edges just beneath the physical bed.
export function skerryLedge(scene:Scene){
  return loadShore((meshes,maps)=>{
    const parts:ReturnType<typeof shape>[]=[]
    function outcrop(x:number,z:number,angle:number,w:number,d:number,h:number){
      const c=Math.cos(angle),s=Math.sin(angle)
      parts.push(shape(meshes.rock,p=>{
        const u=p.x*w,v=p.z*d
        const X=x+c*u-s*v,Z=z+s*u+c*v
        const shelf=.25*(skerryRock(X-.41,Z)+skerryRock(X+.41,Z)+skerryRock(X,Z-.41)+skerryRock(X,Z+.41))
        const height=.31*skerryRock(X,Z)+.69*shelf+h*(p.y-.15)
        p.set(X,Math.min(2.38,height),Z)
      }))
    }
    for(let i=0;i<9;i++){
      const a=i*2*Math.PI/9
      outcrop(towerX+6.63*Math.cos(a),6.63*Math.sin(a),a+.35*Math.sin(i*5),
        1.29+.21*Math.sin(i*2),1.64,1.02+.37*Math.cos(i*4))
    }
    outcrop(-11.4,-2.7,.49,1.4,2.2,1.18)
    outcrop(8.65,2.4,.08,1.1,2.29,1.42)
    outcrop(12.4,4.3,-.31,.93,1.64,.92)
    outcrop(-7.54,9.2,1.64,1.14,1.69,.91)
    // Reuse the coastal scan in the same draw. Keep the rock spurs
    // across the channel above the outer swell and below the main ridge.
    for(const [u,d,w,h,a] of [[-48,75,1.93,9,.62],[-39,74,1.49,5,2.7],
      [49,79,2.86,9,.18],[55,78,2.36,5.1,-1.4],[62,84,1.84,6,2.4],[73,96,2,9,.37]]){
      const c=Math.cos(a),s=Math.sin(a)
      parts.push(shape(meshes.farRock,p=>{
        const x=u+w*(c*p.x+s*p.z-.74*p.y),z=d+w*(c*p.z-s*p.x)
        p.set(towerX-.5547*x-.83205*z,h*p.y-1.2,-.83205*x+.5547*z)
      }))
    }
    const stones=rockBatch(parts,maps,2)
    stones.name='Scanned skerry'
    const rock=stones.material.colorNode as Node<'vec3'>
    const veil=positionWorld.distance(cameraPosition).smoothstep(53,148)
    stones.material.colorNode=mix(rock.mul(vec3(.53,.78,.94)),vec3(.127,.166,.21),veil)
    scene.add(stones)
    for(const part of [...parts,...Object.values(meshes)])part?.dispose()
    return ()=>{
      stones.removeFromParent()
      stones.geometry.dispose()
      stones.material.dispose()
    }
  })
}

const drain=wgslFn(`fn copingDrain(p:vec3f,q:vec2f,t:f32,cell:vec4f,wet:f32)->vec4f{
  let h=q.y;
  let radial=normalize(p.xz-vec2f(-2.,0.));
  let outflow=dot(cell.yz,radial)/max(.04,cell.x);
  let timeDry=12.*(1.-sqrt(saturate(wet)));
  let age=sqrt(5.3*h/9.81);
  let supply=max(smoothstep(.0,.15,cell.x)*smoothstep(-.25,.63,outflow),
      smoothstep(.0,.089,timeDry)*(1.-smoothstep(age+.18,age+.68,timeDry)));
  let a=q.x*6.283185;
  let ribs=.51+.21*sin(47.*a+1.4*sin(7.*a)+t*2.)+.18*cos(78.*a-3.*(t-age));
  let speed=.19+.47*ribs+.22*clamp(outflow,0.,2.)+.13*sin(a*21.+t*2.);
  let pulse=.68+.26*sin(a*13.+3.*(t-age))+.15*cos(23.*a+sin(a*5.));
  let xz=p.xz+radial*(.02+age*speed);
  return vec4f(xz.x,2.604+min(.18,cell.x)-2.65*h,xz.y,supply*ribs*pulse);
}`)
const runoff=wgslFn(`fn rockRunoff(q:vec2f,t:f32,m:f32,p:vec3f)->vec4f{
  let n=cross(dpdx(p),dpdy(p));
  let side=abs(n.y)*inverseSqrt(max(1.e-14,dot(n,n)));
  let phase=t-sqrt(.54*q.y);
  let x=q.x*6.283185;
  let ribs=.53*sin(152.*x+1.65*sin(27.*x+phase*3.))+.25*sin(434.*x-4.*phase);
  let torn=m+.31*ribs+.19*sin(234.*x+31.*phase)-.29*q.y;
  let white=smoothstep(.03,.56,torn);
  let water=mix(vec3f(.04,.136,.17),vec3f(.59,.74,.81),.13+.83*white);
  return vec4f(water*(.71+.4*side+.32*ribs),smoothstep(.04,.46,m)*(.14+.76*white));
}`)

// The wetness law is quadratic in remaining drying time. Invert it at
// the last row of coping cells to retain the falling tail after draining.
export function copingWater(scene:Scene,state:StorageBufferAttribute,wet:StorageBufferAttribute){
  const geometry=new PlaneGeometry(1,1,576,15)
  const p=geometry.attributes.position,q=geometry.attributes.uv
  const cells=new Uint32Array(p.count)
  const {width,height,dx}=headland
  for(let i=0;i<p.count;i++){
    const a=q.getX(i)*2*Math.PI,c=Math.cos(a),s=Math.sin(a)
    const x=towerX+(platformRadius-.24)*c,z=(platformRadius-.24)*s
    cells[i]=Math.floor(z/dx+height/2)*width+Math.floor(x/dx+width/2)
    p.setXYZ(i,towerX+5.1*c,0,5.1*s)
  }
  geometry.setAttribute('rimCell',new BufferAttribute(cells,1))
  const t=uniform(0),i=uint(attribute('rimCell','uint'))
  const data=drain({p:attribute('position','vec3'),q:uv(),t,cell:storage(state,'vec4').toReadOnly().element(i),
    wet:storage(wet,'float').toReadOnly().element(i)}) as Node<'vec4'>
  const film=runoff({q:uv(),t,m:varying(data.w),p:positionWorld}) as Node<'vec4'>
  const material=new MeshBasicNodeMaterial({transparent:true,depthWrite:false,side:DoubleSide})
  material.forceSinglePass=true
  material.positionNode=data.xyz
  material.colorNode=film.xyz
  material.opacityNode=film.w
  const mesh=new Mesh(geometry,material)
  mesh.name='Gallery runoff'
  mesh.frustumCulled=false
  mesh.renderOrder=2
  scene.add(mesh)
  return {update(time:number){t.value=time},dispose(){mesh.removeFromParent();geometry.dispose();material.dispose()}}
}
