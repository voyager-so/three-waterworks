import {Color,DoubleSide,Mesh,MeshBasicNodeMaterial,Vector3,type Node,type Scene} from 'three/webgpu'
import {attribute,cameraPosition,normalWorld,positionWorld,texture,wgslFn} from 'three/tsl'
import {mergeVertices} from 'three/addons/utils/BufferGeometryUtils.js'
import {frothTexture} from '../src/spectral/froth'
import {outcrop} from './outcrop'
import {Batch} from './assets-geometry'
import {fordBed} from './ford-bed'

const slate=wgslFn(`fn fordSlate(p:vec3f,up:vec3f,c:vec3f,eye:vec3f,visible:f32,
    map:texture_2d<f32>,smp:sampler)->vec3f{
  let key=normalize(vec3f(-.52,.56,-.65));
  let view=normalize(eye-p);
  let elevation=p.y+.019*p.z;
  let a=mineral(p*.21,up,map,smp);
  let b=mineral(p*.94,up,map,smp);
  let grain=mineral(p*4.13,up,map,smp);
  let n=normalize(up+.47*vec3f(b.g-.5,grain.r-.5,b.r-.5)+.26*(grain.rgb-.5));
  let wet=1.-smoothstep(.078,.41,elevation+.18*(b.g-.5)+.09*(grain.r-.5));
  let moss=smoothstep(.52,.84,.57*a.g+.28*b.r+.15*grain.g+.17*n.y)*(1.-wet);
  let pigment=c*coastalBeds(p,n,a,b,grain)*mix(vec3f(1.51,1.52,1.47),vec3f(.73,1.23,.29),moss);
  let light=vec3f(.43,.54,.66)*(.68+.32*n.y)+vec3f(2.1,1.56,1.06)*visible*saturate(dot(key,n));
  let ray=reflect(-view,n);
  let rim=.041+.52*pow(1.-saturate(dot(n,view)),4.);
  let spec=pow(saturate(dot(ray,key)),71.)*visible;
  let sky=vec3f(.39,.52,.67)*smoothstep(-.42,.61,ray.y);
  return pigment*light*(1.-.49*wet)+wet*(rim*sky+spec);
}`,[outcrop])

/** Angular, weathered stones. Their visible faces are also the collision proxy. */
export function fordStones(){
  const b=new Batch(11000)
  let seed=342
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  const tau=Math.PI*2
  function add(x:number,z:number,r:number){
    const base=fordBed(x,z)-.073
    const turns=rand()*tau
    const slope=.24*rand()-.12
    const tone=new Color(0x756957).lerp(new Color(0x67666b),rand()).multiplyScalar(.77+.51*rand())
    const scale=.66+.52*rand()
    const radial=Array.from({length:10},()=>.75+.42*rand())
    let last:Vector3[]=[]
    for(const [y,radius] of [[-.6,.74],[.2,1],[.83,.77],[1.14,.41],[1.21,0]]){
      const points=radial.map((v,i)=>{
        const a=turns+i*tau/10
        const u=radius*v*Math.cos(a),w=radius*v*Math.sin(a)
        return new Vector3(x+r*(u-.16*y),base+r*(scale*y+slope*u+.18*radius*(rand()-.5)),z+1.22*r*w)
      })
      if(last.length)for(let i=0;i<10;i++){
        const j=(i+1)%10
        if(radius===0)b.tri(last[i],points[i],last[j],tone)
        else b.quad(last[i],points[i],points[j],last[j],tone)
      }
      last=points
    }
  }
  for(const [x,z,r] of [[-5.9,-6.2,1.36],[4.84,-4.4,.86],[3.71,-5.3,.64],[-1.9,-8,.82],[-3.7,4.13,.56],
    [-7.2,6.15,1.18],[5.69,7.85,1.05],[1.3,10.43,.67],[-5.8,-11,.85],[.1,-12,.69]]){
    add(x,z,r)
    for(let i=0;i<6;i++){
      const a=rand()*tau,d=r*(1+rand())
      const side=z+d*Math.sin(a)
      if(Math.abs(side)>3.25&&Math.abs(side)<13.18)add(x+d*Math.cos(a),side,r*(.15+.36*rand()))
    }
  }
  const g=b.geometry(false)
  // Smooth the weathered shoulders while keeping the exact positions
  // and triangle order used to bake the collision surface.
  const smooth=mergeVertices(g)
  smooth.computeVertexNormals()
  g.setAttribute('normal',smooth.toNonIndexed().attributes.normal)
  const tile=frothTexture(),map=texture(tile)
  const material=new MeshBasicNodeMaterial({side:DoubleSide})
  const mesh=new Mesh(g,material)
  mesh.name='Ford boulders'
  return {mesh,addTo(scene:Scene,sunAt:(p:Node<'vec3'>)=>Node<'float'>){
    material.colorNode=slate({p:positionWorld,up:normalWorld,c:attribute('color','vec3'),eye:cameraPosition,visible:sunAt(positionWorld),map,smp:map}) as Node<'vec3'>
    scene.add(mesh)
  },dispose(){mesh.removeFromParent();g.dispose();tile.dispose();material.dispose()}}
}
